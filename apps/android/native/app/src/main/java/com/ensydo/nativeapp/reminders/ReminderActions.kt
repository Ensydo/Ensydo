package com.ensydo.nativeapp.reminders

import android.content.Context
import android.util.Log
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.CoreLibrary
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
 * app on screen (9XB7nBy1). The tap is kept on disk first ([PendingActions]) and the alarm armed
 * again from the alarms kept (less the occurrence just done), so a process killed seconds after
 * the tap (x9r0Vqk6) loses neither the Done nor the next reminder; a background job
 * ([ReminderWork]) writes what a killed run left. With the app's core open, it goes there
 * ([live]), and the app's watch of the alarms arms again. Otherwise a core of its own opens the
 * store as a cold start does (the session and the storage key from the Keystore, the master key
 * from its device copy: offline too), writes, keeps the alarms it then works out, pushes if it
 * can within a few seconds (else the next sync does), and closes. One at a time, and never beside
 * the app's core: the app's start waits for [gate].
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
        /**
         * Sends a `reminder` event (once the core unlocked, the app sends it on); the app calls
         * [liveEnded] as each of its core's `reminder` calls ends.
         */
        fun reminder(event: JSONObject)
    }

    @Volatile
    var live: Live? = null

    /** Runs [event] (`{"feature":"reminder",…}`); off the main thread, blocking until it's written. */
    fun run(c: Context, event: JSONObject) {
        OffMain.check("ReminderActions.run")
        // On disk before anything else, then the next alarm from what's kept, then the job that
        // writes it should this process die before it's written.
        val entry = try {
            PendingActions.add(c, event)
        } catch (e: Exception) {
            Log.w(TAG, "a reminder's action couldn't be kept: ${e::class.simpleName}")
            null
        }
        Notices.arm(c)
        if (entry == null) {
            // Not kept (the disk failed): written at once all the same, as before there was a queue.
            val l = live
            if (l != null) {
                l.reminder(event)
            } else {
                gate.withLock { runCatching { alone(c, listOf(null to event)) } }
                Notices.arm(c)
            }
            return
        }
        ReminderWork.later(c)
        write(c)
    }

    /**
     * Writes what's waiting ([PendingActions]): to the app's core when it's open, else with a core
     * of its own. True when nothing is left to try again later.
     */
    fun write(c: Context): Boolean {
        OffMain.check("ReminderActions.write")
        if (toLive(c)) return true
        val wrote = gate.withLock {
            // The app may have opened while this waited.
            if (toLive(c)) return true
            // Another run may have written them meanwhile.
            val waiting = PendingActions.all(c)
            if (waiting.isEmpty()) return true
            try {
                alone(c, waiting.map { it.qid to it.event })
            } catch (e: Exception) {
                Log.w(TAG, "a reminder's action failed: ${e::class.simpleName}")
                false
            }
        }
        Notices.arm(c)
        return wrote && PendingActions.all(c).isEmpty()
    }

    /** Sent to the app's core but not written yet, oldest first: its `reminder` calls end in that order. */
    private val sent = ArrayDeque<String>()

    /** The context [sent]'s entries are kept in. */
    @Volatile
    private var sentIn: Context? = null

    /** Hands what's waiting and not sent yet to the app's core; false when it isn't open. */
    private fun toLive(c: Context): Boolean {
        val l = live ?: return false
        val fresh = synchronized(sent) {
            sentIn = c.applicationContext
            PendingActions.all(c).filter { it.qid !in sent }.onEach { sent.addLast(it.qid) }
        }
        for (e in fresh) {
            PendingActions.tried(c, e.qid)
            l.reminder(e.event)
        }
        return true
    }

    /**
     * One of the app's core's `reminder` calls ended ([written]: without an error): the oldest one
     * sent from here goes ([PendingActions]); a failed one stays for the job to try again. Any
     * thread; the disk work is off the caller's. A Done from the app's own Reminders page ends
     * the same way and may take the place of one sent from here: that one is already queued in
     * the core behind it, so at worst it's dropped from disk a moment early.
     */
    fun liveEnded(written: Boolean) {
        val (qid, c) = synchronized(sent) { (sent.removeFirstOrNull() ?: return) to sentIn }
        if (written && c != null) disk.execute { runCatching { PendingActions.remove(c, qid) } }
    }

    /** The app's core closed: what it didn't write stays on disk, for the next run or the job. */
    fun liveClosed() {
        synchronized(sent) { sent.clear() }
    }

    private val disk = java.util.concurrent.Executors.newSingleThreadExecutor { Thread(it, "ensydo-actions").apply { isDaemon = true } }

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

    /**
     * Writes [events] in order with a core of its own, each dropped from what's waiting
     * ([PendingActions], by its qid; null: not kept) once written; false when it couldn't write
     * them all (signed out, not unlocked, no engine, a failure or the time up): the rest waits.
     */
    private fun alone(c: Context, events: List<Pair<String?, JSONObject>>): Boolean {
        val deadline = System.nanoTime() + BUDGET_MS * 1_000_000
        val keys = DeviceKeys(c)
        // Signed out: nothing to write to.
        val session = keys.session() ?: return false
        val db = File(c.noBackupFilesDir, AppViewModel.DB)
        CoreLibrary.load()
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
                return false
            }
            d.send { AppViewModel.event("sync", "open").put("now", at).put("userId", session.userId) }
            if (notes.await(STEP_MS) { n -> n.takeIf { it is SyncNote.Ended && it.call == "open" || it is SyncNote.Failed && it.call == "open" } } !is SyncNote.Ended) {
                Log.w(TAG, "a reminder's action: the engine didn't open")
                return false
            }
            var all = true
            for ((qid, event) in events) {
                qid?.let { PendingActions.tried(c, it) }
                d.send { event }
                when (val done = notes.await(STEP_MS) { n -> n.takeIf { it is SyncNote.Ended && it.call == "reminder" || it is SyncNote.Failed && it.call == "reminder" } }) {
                    // Off the disk the moment it's written: a kill after this doesn't write it twice.
                    is SyncNote.Ended -> qid?.let { PendingActions.remove(c, it) }
                    else -> {
                        Log.w(TAG, "a reminder's action wasn't written: ${(done as? SyncNote.Failed)?.error ?: "timeout"}")
                        all = false
                        break
                    }
                }
            }
            // The alarms as they are after the write (the screens follow it before the next note).
            keep(c, d, deadline)
            // Just this device: nothing to push.
            if (session.local) return all
            d.send { AppViewModel.event("sync", "sync").put("now", System.currentTimeMillis()) }
            notes.await(PUSH_MS) { n -> n.takeIf { it == SyncNote.Synced || it is SyncNote.Failed && it.call == "sync" } }
            return all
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
