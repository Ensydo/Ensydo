package com.ensydo.nativeapp.reminders

import android.content.Context
import android.util.Log
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.Driver
import com.ensydo.nativeapp.core.DriverListener
import com.ensydo.nativeapp.core.Http
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.core.SyncNote
import java.io.File
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock
import org.json.JSONArray
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.Core
import uniffi.ensydo_core_uniffi.SqliteStore

/**
 * A reminder's Done, Snooze or Seen, written by the core (its `reminder` feature) without the
 * app on screen (9XB7nBy1). With the app's core open, it goes there ([live]), and the app's
 * watch of the alarms arms again. Otherwise a core of its own opens the store as a cold start
 * does (the session and the storage key from the Keystore, the master key from its device
 * copy: offline too), writes, keeps the alarms it then works out, pushes if it can within a few
 * seconds (else the next sync does), and closes. One at a time, and never beside the app's
 * core: the app's start waits for [gate].
 */
object ReminderActions {
    private const val TAG = "EnsydoAlarms"

    /** A step's longest wait. */
    private const val STEP_MS = 4_000L

    /** How long a push may take before it's left to the next sync. */
    private const val PUSH_MS = 3_000L

    /**
     * All of it, opening to closing: a broadcast's receiver has about 10 s ([android.content.BroadcastReceiver.goAsync]),
     * so every step's wait ends by then, whatever is left.
     */
    private const val BUDGET_MS = 9_000L

    /** Held while a core of its own is open; the app takes it before it opens its own. */
    val gate = ReentrantLock()

    /** The app's core, while it's open: an action goes there. */
    interface Live {
        /** Sends a `reminder` event (once the core unlocked, the app sends it on). */
        fun reminder(event: JSONObject)
    }

    @Volatile
    var live: Live? = null

    /** Runs [event] (`{"feature":"reminder",…}`); off the main thread, blocking until it's written. */
    fun run(c: Context, event: JSONObject) {
        OffMain.check("ReminderActions.run")
        live?.let {
            it.reminder(event)
            return
        }
        gate.withLock {
            // The app may have opened while this waited.
            live?.let {
                it.reminder(event)
                return
            }
            try {
                alone(c, event)
            } catch (e: Exception) {
                Log.w(TAG, "a reminder's action failed: ${e::class.simpleName}")
            }
        }
        Notices.arm(c)
    }

    /** What the core said, as the steps wait for it. */
    private class Notes(private val deadline: Long) : DriverListener {
        val queue = LinkedBlockingQueue<Any>()

        override fun onSync(note: SyncNote) {
            queue.add(note)
        }

        override fun onAccount(note: AccountNote) {
            queue.add(note)
        }

        override fun onBrowse(browse: BrowseModel) = Unit

        override fun onScreens(changed: JSONArray) {
            queue.add(changed)
        }

        /** The first note [match] takes within [ms] and the deadline, else null (the notes before it are dropped). */
        fun <T> await(ms: Long, match: (Any) -> T?): T? {
            val until = minOf(System.nanoTime() + ms * 1_000_000, deadline)
            while (true) {
                val left = until - System.nanoTime()
                if (left <= 0) return null
                val note = queue.poll(left, TimeUnit.NANOSECONDS) ?: return null
                match(note)?.let { return it }
            }
        }
    }

    private fun alone(c: Context, event: JSONObject) {
        val deadline = System.nanoTime() + BUDGET_MS * 1_000_000
        val keys = DeviceKeys(c)
        // Signed out: nothing to write to.
        val session = keys.session() ?: return
        val db = File(c.noBackupFilesDir, AppViewModel.DB)
        val store = SqliteStore.open(db.absolutePath, keys.storageKey(db), DeviceKeys.random32())
        val notes = Notes(deadline)
        val d = Driver(Core.withSeed(DeviceKeys.random32()), store, Http(session.server, session.token), notes)
        try {
            val at = System.currentTimeMillis()
            d.send { AppViewModel.screensStart(session, at, c.getString(R.string.list_inbox)) }
            d.send { AppViewModel.event("screens", "show").put("key", JSONObject(AlarmsModel.KEY)) }
            d.send { AppViewModel.event("account", if (session.local) "startLocal" else "unlock").put("now", at).put("userId", session.userId) }
            val unlocked = notes.await(STEP_MS) { it as? AccountNote }
            if (unlocked !is AccountNote.Unlocked || !unlocked.unlocked) {
                Log.w(TAG, "a reminder's action: not unlocked ($unlocked)")
                return
            }
            d.send { AppViewModel.event("sync", "open").put("now", at).put("userId", session.userId) }
            if (notes.await(STEP_MS) { n -> n.takeIf { it is SyncNote.Ended && it.call == "open" || it is SyncNote.Failed && it.call == "open" } } !is SyncNote.Ended) {
                Log.w(TAG, "a reminder's action: the engine didn't open")
                return
            }
            d.send { event }
            when (val done = notes.await(STEP_MS) { n -> n.takeIf { it is SyncNote.Ended && it.call == "reminder" || it is SyncNote.Failed && it.call == "reminder" } }) {
                is SyncNote.Ended -> Unit
                else -> {
                    Log.w(TAG, "a reminder's action wasn't written: ${(done as? SyncNote.Failed)?.error ?: "timeout"}")
                    return
                }
            }
            // The alarms as they are after the write (the screens follow it before the next note).
            keep(c, d, deadline)
            // Just this device: nothing to push.
            if (session.local) return
            d.send { AppViewModel.event("sync", "sync").put("now", System.currentTimeMillis()) }
            notes.await(PUSH_MS) { n -> n.takeIf { it == SyncNote.Synced || it is SyncNote.Failed && it.call == "sync" } }
        } finally {
            d.close()
        }
    }

    /** Keeps the core's alarms once it has them. */
    private fun keep(c: Context, d: Driver, deadline: Long) {
        val until = minOf(System.nanoTime() + STEP_MS * 1_000_000, deadline)
        while (System.nanoTime() < until) {
            val json = d.screen(AlarmsModel.KEY)
            if (json != null && AlarmsModel.parse(JSONObject(json)) != null) {
                AlarmBook.save(c, json)
                return
            }
            Thread.sleep(POLL_MS)
        }
        Log.w(TAG, "the alarms weren't worked out in time")
    }

    private const val POLL_MS = 20L
}
