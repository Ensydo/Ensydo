package com.ensydo.nativeapp.capture

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.reminders.ReminderWork
import com.ensydo.shared.Vault
import java.io.IOException
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONException
import org.json.JSONObject

/**
 * Tasks typed or spoken into quick add over other apps ([com.ensydo.app.QuickAddActivity]) and not
 * yet written by a core: the card closes at once, so each is on disk first, then a core writes it
 * ([ReminderActions.write]: the app's when it's open, else one of its own; [ReminderWork] what a
 * killed run left) and it goes. Each is the core's `add` event `quick` with the new task's id, so
 * one sent twice is one task. It stays until it's written: a typed task is never given up.
 *
 * Each is sealed with the Keystore, or not kept at all: what was typed is never on disk in the
 * clear. It belongs to the account signed in when it was typed: logging out takes it away
 * ([clear]), and another account's core never gets it ([waiting]). A session that merely ended
 * (the password is asked for again) leaves it, sealed, for that account's next log-in, whoever
 * is signed in meanwhile.
 */
object QuickAdds {
    private const val TAG = "EnsydoQuickAdd"
    private const val PREFS = "ensydo-quick-adds"

    /** The write's time while the process still runs for the card that just closed. */
    private const val WRITE_MS = 9_000L

    /** How long Start syncing waits for what's kept to be written. */
    private const val HAND_OVER_MS = 10_000L

    /** What became of a task: [Kept] it will be written; else nothing was kept ([Moving]: the old app's data isn't here yet, [MoveGate]). */
    enum class Kept { Kept, Moving, SignedOut, Failed }

    /** One task: its [id], the [user] it's for, the core's [event]. */
    class Entry(val id: String, val user: String, val event: JSONObject) {
        /** [event] as it's sent now: its dates are read as of when it was typed (`typed`). */
        fun sent(): JSONObject = JSONObject(event.toString()).put("now", System.currentTimeMillis())
    }

    private fun prefs(c: Context): SharedPreferences = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** The profile leaves its store (Start syncing, [handOver]): what's typed now would be left behind. */
    @Volatile
    private var held = false

    /** Whether the profile is leaving its store now (nothing is kept, [handOver]). */
    fun leaving(): Boolean = held

    /**
     * Before the profile leaves its store: from now on (until [release]) nothing is kept, and what
     * is goes to the app's core, which is open, as do the reminders' buttons tapped before
     * ([PendingActions]: they'd go with the store's leave, unwritten); whether it wrote it all
     * within [ms]. The rest stays kept.
     */
    fun handOver(c: Context, ms: Long = HAND_OVER_MS): Boolean {
        OffMain.check("QuickAdds.handOver")
        // Under the lock: none is on its way to the disk once it's held.
        synchronized(this) { held = true }
        return try {
            ReminderActions.write(c)
            val until = System.nanoTime() + ms * 1_000_000
            while (any(c) || PendingActions.all(c).isNotEmpty()) {
                if (System.nanoTime() >= until) return false
                Thread.sleep(50)
            }
            true
        } catch (e: Exception) {
            Log.w(TAG, "the quick adds couldn't be handed over: ${e::class.simpleName}")
            false
        }
    }

    /** The profile stayed, or has left. Any thread (it waits for nothing). */
    fun release() {
        held = false
    }

    /**
     * Keeps a task for the account signed in now: on disk, sealed, before this returns. The
     * session is read under the lock [clear] and [handOver] take, so one typed while logging out is
     * either cleared with the rest or not kept. None for a local profile that isn't in its store
     * (a Start syncing cut short): it's kept aside, and the task would be left behind.
     * The watch's ([com.ensydo.nativeapp.watch.WatchLink]) come with their [id], the [list] they
     * go to and the date they [start] on unless the title names one.
     */
    @Synchronized
    fun add(
        c: Context,
        title: String,
        body: String,
        link: String,
        at: Long,
        id: String = UUID.randomUUID().toString(),
        list: String = "",
        start: String = "",
    ): Kept {
        OffMain.check("QuickAdds.add")
        return try {
            val keys = DeviceKeys(c)
            // Whose it would be isn't known before the move is over.
            if (!MoveGate.settled(c)) return Kept.Moving
            val session = keys.session() ?: return Kept.SignedOut
            if (held || session.local && !ReminderActions.ownStore(keys, session)) return Kept.Failed
            val event = AppViewModel.event("add", "quick").put("now", at).put("typed", at).put("id", id).put("title", title)
            if (body.isNotEmpty()) event.put("body", body)
            if (link.isNotEmpty()) event.put("link", link)
            if (list.isNotEmpty()) event.put("list", list)
            if (start.isNotEmpty()) event.put("orStart", start)
            val sealed = Vault.seal(JSONObject().put("user", session.userId).put("event", event).toString(), first = false)
            if (prefs(c).edit().putString(id, sealed).commit()) Kept.Kept else Kept.Failed
        } catch (e: Exception) {
            Log.w(TAG, "a quick add couldn't be kept: ${e::class.simpleName}")
            Kept.Failed
        }
    }

    /**
     * Keeps [event], an add the Capacitor app hadn't applied, for [user], whom the move (movein/)
     * is about to sign in: as [add] does, and the same [id] once only. Throws when it can't.
     */
    @Synchronized
    internal fun adopt(c: Context, user: String, id: String, event: JSONObject) {
        OffMain.check("QuickAdds.adopt")
        val sealed = Vault.seal(JSONObject().put("user", user).put("event", event).toString())
        if (!prefs(c).edit().putString(id, sealed).commit()) throw IOException("a quick add couldn't be kept")
    }

    /** What waits for the account signed in now, oldest first. */
    fun waiting(c: Context): List<Entry> {
        OffMain.check("QuickAdds.waiting")
        return look(c).first
    }

    /**
     * What waits for the account signed in now, oldest first, and whether there's one that
     * couldn't be opened for now (a Keystore that fails: it stays, whose it is isn't known).
     * Another account's stays for it; one this phone's key can't open any more, or with no task in it, goes.
     */
    @Synchronized
    private fun look(c: Context): Pair<List<Entry>, Boolean> {
        val none = emptyList<Entry>() to false
        val kept = prefs(c).all
        if (kept.isEmpty()) return none
        val user = DeviceKeys(c).session()?.userId ?: return none
        val gone = mutableListOf<String>()
        var shut = false
        val out = kept.mapNotNull { (id, sealed) ->
            try {
                val o = JSONObject(Vault.open(sealed as String))
                Entry(id, o.getString("user"), o.getJSONObject("event")).takeIf { it.user == user }
            } catch (_: Vault.Gone) {
                null.also { gone += id }
            } catch (_: JSONException) {
                // Opened, but no task in it: it never will be, and Start syncing would wait for it for good.
                null.also { gone += id }
            } catch (e: Exception) {
                Log.w(TAG, "a quick add couldn't be opened: ${e::class.simpleName}")
                shut = true
                null
            }
        }
        if (gone.isNotEmpty()) prefs(c).edit().apply { gone.forEach(::remove) }.commit()
        return out.sortedBy { it.event.optLong("typed") } to shut
    }

    /** Whether anything is left to write for the account signed in now, what can't be opened for now included. */
    fun any(c: Context): Boolean {
        OffMain.check("QuickAdds.any")
        val (waiting, shut) = look(c)
        return shut || waiting.isNotEmpty()
    }

    /** Written: it goes. */
    @Synchronized
    fun remove(c: Context, id: String) {
        OffMain.check("QuickAdds.remove")
        prefs(c).edit().remove(id).commit()
    }

    /** Logged out: nothing is written for the account that's gone. After its session went. */
    @Synchronized
    fun clear(c: Context) {
        OffMain.check("QuickAdds.clear")
        prefs(c).edit().clear().commit()
    }

    private fun worker(name: String) = Executors.newSingleThreadExecutor { Thread(it, name).apply { isDaemon = true } }

    /** Apart from each other: the next card doesn't wait for the last one's write. */
    private val keeper = worker("ensydo-quick-keep")
    private val writer = worker("ensydo-quick-write")

    /** Keeps a task off the main thread, says so to [then] (on [keeper]'s thread), and has it written. */
    fun save(c: Context, title: String, body: String, link: String, then: (Kept) -> Unit) {
        val app = c.applicationContext
        val at = System.currentTimeMillis()
        keeper.execute {
            val kept = add(app, title, body, link, at)
            then(kept)
            if (kept == Kept.Kept) write(app)
        }
    }

    /** Has what's kept written now, on [writer]'s thread, and by the job should this process die first. */
    fun write(c: Context) {
        val app = c.applicationContext
        ReminderWork.later(app)
        writer.execute { runCatching { ReminderActions.write(app, System.nanoTime() + WRITE_MS * 1_000_000) } }
    }
}
