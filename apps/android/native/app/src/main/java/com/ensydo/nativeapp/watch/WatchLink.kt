package com.ensydo.nativeapp.watch

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import androidx.annotation.VisibleForTesting
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.shared.Vault
import java.security.MessageDigest
import java.util.UUID
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The phone's side of the watch app (Wear OS; the Play build only, [Wear]). The watch has no
 * account, no keys and no sync: the phone hands it [WatchView] after every change, over the
 * Wearable Data Layer, and takes its new tasks and ticks as messages, which go the way quick
 * add's and a reminder's Done go (on disk first, then a core writes them).
 *
 * - [ADD]: `{ qid, title, list?, start? }` (the title is read as quick add's; `start`,
 *   "YYYY-MM-DD", is the date of the page it was added on, unless the title names one).
 * - [DONE]: `{ qid, id, occ }`.
 * - [HELLO]: the watch has no view (just installed): it's sent again.
 *
 * `qid` is the watch's own id for the action: it may send one again, so each is taken once.
 * Only once a watch was ever seen ([inUse]) is its view worked out at all.
 */
// @feature:capture.watch
object WatchLink {
    private const val TAG = "EnsydoWatch"
    private const val PREFS = "ensydo-watch"
    const val ADD = "/ensydo/add"
    const val DONE = "/ensydo/done"
    const val HELLO = "/ensydo/hello"

    /** The view's DataItem, and its fields: the view, and when the watch last asked for it (a put must change the item to be heard). */
    const val VIEW = "/ensydo/snapshot"
    const val VIEW_FIELD = "view"
    const val ASKED_FIELD = "asked"

    private const val IN_USE = "inUse"

    /** The SHA-256 of the view last put: it holds titles, and these preferences aren't sealed. */
    private const val SENT = "sent"
    private const val ASKED = "asked"
    private const val SEEN = "seen"
    private const val DAY = "day"

    /** Tasks from the watch that couldn't be handed on yet, each sealed ([later]). */
    private const val LATER = "later"

    /** What the watch sent before the Capacitor app's data was here, each sealed ([hold]). */
    private const val HELD = "held"
    private const val KEEP_SEEN = 200

    /** How often, and how far apart, a task that couldn't be kept is tried: the watch won't send it again. */
    private const val KEEP_TRIES = 8
    private const val KEEP_WAIT_MS = 1_000L

    private val DATE = Regex("\\d{4}-\\d{2}-\\d{2}")

    /** The Data Layer ([Wear]; the F-Droid build has none). */
    interface Layer {
        /** Whether a watch is connected to this phone now. Blocking. */
        fun watchHere(c: Context): Boolean

        /** Puts the [view] for the watch; [done] is told once it's there (not when it failed). */
        fun put(c: Context, view: String, asked: Long, done: () -> Unit)
    }

    @VisibleForTesting
    @Volatile
    var layer: Layer = Wear

    /** The wait between two tries (a test doesn't). */
    @VisibleForTesting
    @Volatile
    var pause: () -> Unit = { Thread.sleep(KEEP_WAIT_MS) }

    private fun prefs(c: Context): SharedPreferences = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** Whether this phone ever had a watch: without one its view isn't worked out. */
    fun inUse(c: Context): Boolean = prefs(c).getBoolean(IN_USE, false)

    /** Looks for a watch, once a start; whether there is (or was) one. Blocking, off the main thread. */
    fun look(c: Context): Boolean {
        OffMain.check("WatchLink.look")
        resume(c)
        again(c)
        if (inUse(c)) {
            // The empty view of a log-out that didn't get there.
            if (prefs(c).getString(SENT, null) == null) empty(c)
            return true
        }
        if (!layer.watchHere(c)) return false
        prefs(c).edit().putBoolean(IN_USE, true).commit()
        return true
    }

    private var put = 0

    /**
     * Hands the watch the view of the core's `watch` screen [model]; the signed-out one when
     * nobody is signed in any more. One that's there already isn't put again.
     */
    @Synchronized
    fun publish(c: Context, model: WatchModel) {
        OffMain.check("WatchLink.publish")
        if (!inUse(c) || !MoveGate.settled(c)) return
        // Read under the lock [signedOut] takes: a view worked out before a log-out never follows it.
        if (DeviceKeys(c).session() == null) return put(c, WatchView.signedOut())
        // Signed in (again): what the watch added meanwhile.
        again(c)
        val done = PendingActions.all(c).map { it.event }.filter { it.optString("event") == "done" }.map { it.optString("id") to it.optString("occ") }.toSet()
        put(c, WatchView.of(c, model) { id, occ -> (id to occ) in done })
        // Its Today is another day's from then on, whether or not the app runs.
        val day = model.nextDayAt
        if (day != null && day != prefs(c).getLong(DAY, 0)) {
            prefs(c).edit().putLong(DAY, day).apply()
            WatchWork.at(c, day)
        }
    }

    /**
     * Logged out, after the session went: nothing of the account stays on the watch, also when
     * none was seen yet (one the Capacitor app served has that app's view). [ended]: the session
     * only ended (the password is asked for again), so what the watch added waits for it, as
     * [QuickAdds] does; so it does for a profile on its way to an account (Start syncing).
     */
    @Synchronized
    fun signedOut(c: Context, ended: Boolean = false) {
        OffMain.check("WatchLink.signedOut")
        if (!ended && !QuickAdds.leaving()) forgetLater(c)
        prefs(c).edit().remove(DAY).commit()
        WatchWork.cancel(c)
        put(c, WatchView.signedOut())
    }

    /** The empty view, if nobody is signed in; what waits for an account ([later]) stays. */
    @Synchronized
    fun empty(c: Context) {
        OffMain.check("WatchLink.empty")
        // (Before the move nobody seems signed in, and the watch has the old app's view.)
        if (MoveGate.settled(c) && DeviceKeys(c).session() == null) put(c, WatchView.signedOut())
    }

    private fun put(c: Context, view: JSONObject) {
        val text = view.toString()
        val hash = digest(text)
        val prefs = prefs(c)
        if (prefs.getString(SENT, null) == hash) return
        // Until it's there, none counts as sent.
        prefs.edit().remove(SENT).commit()
        val mine = ++put
        layer.put(c, text, prefs.getLong(ASKED, 0)) { sent(c, mine, hash) }
    }

    @Synchronized
    private fun sent(c: Context, which: Int, hash: String) {
        if (which == put) prefs(c).edit().putString(SENT, hash).apply()
    }

    private fun digest(view: String): String =
        MessageDigest.getInstance("SHA-256").digest(view.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }

    /** A message from the watch, off the main thread; whether it was taken (now or before). */
    fun handle(c: Context, path: String, data: ByteArray): Boolean {
        OffMain.check("WatchLink.handle")
        if (path == HELLO) {
            hello(c)
            return true
        }
        if (path != ADD && path != DONE) return false
        val m = WatchMessage.parse(data)
        if (m == null) {
            Log.w(TAG, "unreadable $path")
            return false
        }
        if (m.qid in seen(c)) return true
        // Marked as taken only once it's kept.
        val at = System.currentTimeMillis()
        val taken = when {
            !MoveGate.settled(c) -> hold(c, path, data, at)
            path == ADD -> add(c, m, at)
            else -> done(c, m, at)
        }
        if (!taken) return false
        took(c, m.qid)
        // A watch the last start didn't see (it was away): from now on it has its view.
        if (!inUse(c)) {
            synchronized(this) { prefs(c).edit().putBoolean(IN_USE, true).commit() }
            show(c)
        }
        return true
    }

    private fun hello(c: Context) {
        synchronized(this) { prefs(c).edit().putBoolean(IN_USE, true).putLong(ASKED, System.currentTimeMillis()).remove(SENT).commit() }
        show(c)
    }

    /** The view now, from the app's core when it's open, else by a job. */
    private fun show(c: Context) {
        val live = ReminderActions.live
        if (live != null) live.watch() else WatchWork.soon(c)
    }

    /**
     * Keeps a message, sealed, until the Capacitor app's data is here ([MoveGate]) and [resume]
     * takes it: nobody is signed in before that, and the watch won't send it again.
     */
    private fun hold(c: Context, path: String, data: ByteArray, at: Long): Boolean {
        repeat(KEEP_TRIES) { n ->
            if (n > 0) pause()
            try {
                val sealed = Vault.seal(HeldMessage(path, String(data, Charsets.UTF_8), at).json(), first = false)
                val kept = synchronized(this) { prefs(c).edit().putString(HELD, JSONArray(strings(c, HELD) + sealed).toString()).commit() }
                if (kept) {
                    WatchWork.soon(c)
                    return true
                }
            } catch (e: Exception) {
                Log.w(TAG, "a message from the watch couldn't be put aside: ${e::class.simpleName}")
            }
        }
        return false
    }

    /** Only one hands on what's held; not the object's own lock: a tick's core hands over the view meanwhile. */
    private val resuming = Any()

    /**
     * Hands on what [hold] kept once the move is over and its account is signed in; whether nothing
     * is left to try. It's the moved account's alone: it waits while that one's data does, and goes
     * when another signs in instead.
     */
    fun resume(c: Context): Boolean {
        OffMain.check("WatchLink.resume")
        if (!MoveGate.settled(c)) return false
        synchronized(resuming) {
            val all = strings(c, HELD)
            if (all.isEmpty()) return true
            if (MoveGate.waits(c)) return false
            val session = DeviceKeys(c).session() ?: return false
            val ours = MoveGate.owner(c) == session.userId
            // One after the other: a tick may be followed by another of the same task.
            for (sealed in all) {
                if (ours && !handOn(c, sealed)) return false
                synchronized(this) { prefs(c).edit().putString(HELD, JSONArray(strings(c, HELD) - sealed).toString()).commit() }
            }
            return strings(c, HELD).isEmpty()
        }
    }

    /** Whether [sealed] needs no other try. */
    private fun handOn(c: Context, sealed: String): Boolean = try {
        val held = HeldMessage.parse(Vault.open(sealed))
        val m = WatchMessage.parse(held.body.toByteArray())
        when {
            m == null -> true
            held.path == ADD -> add(c, m, held.at)
            else -> done(c, m, held.at)
        }
    } catch (_: Vault.Gone) {
        true
    } catch (_: JSONException) {
        true
    } catch (e: Exception) {
        Log.w(TAG, "a message from the watch couldn't be opened: ${e::class.simpleName}")
        false
    }

    private fun add(c: Context, m: WatchMessage, at: Long): Boolean {
        val title = m.title.trim()
        if (title.isEmpty()) return true
        // The task's id too, so it's one task however often it's sent.
        val id = runCatching { UUID.fromString(m.qid).toString() }.getOrElse { UUID.randomUUID().toString() }
        val start = m.start.takeIf(DATE::matches).orEmpty()
        repeat(KEEP_TRIES) { n ->
            if (n > 0) pause()
            when (QuickAdds.add(c, title, "", "", at, id, m.list, start)) {
                QuickAdds.Kept.Kept -> {
                    QuickAdds.write(c)
                    return true
                }
                // ([handle] holds it before it gets here; only quick add's card keeps one for later.)
                QuickAdds.Kept.Moving, QuickAdds.Kept.Later -> return false
                // Nobody to write it for, unless the account it moves to is on its way.
                QuickAdds.Kept.SignedOut -> if (!QuickAdds.leaving() || later(c, title, at, id, m.list, start)) return true
                // The profile is on its way to an account (Start syncing): it waits for that.
                QuickAdds.Kept.Failed -> if (later(c, title, at, id, m.list, start)) return true
            }
        }
        Log.w(TAG, "a task from the watch couldn't be kept")
        return false
    }

    /** Keeps a task, sealed, until [QuickAdds] takes it ([again]): the watch has let go of it. */
    @Synchronized
    private fun later(c: Context, title: String, at: Long, id: String, list: String, start: String): Boolean = try {
        // (No session: the profile has left its store and its account isn't here yet.)
        val session = DeviceKeys(c).session()
        val add = WaitingAdd(id, title, at, list, start, session?.userId.orEmpty(), session == null || session.local)
        val kept = prefs(c).edit().putString(LATER, JSONArray(laterOf(c) + Vault.seal(add.json(), first = false)).toString()).commit()
        if (kept) WatchWork.soon(c)
        kept
    } catch (e: Exception) {
        Log.w(TAG, "a task from the watch couldn't be put aside: ${e::class.simpleName}")
        false
    }

    /**
     * Hands on what [later] kept, now that it may go: to the profile it was added in, or to the
     * account that one became. Whether nothing is left to try. Another account's stays for it.
     * (A kept move doesn't know its account: after one cut short, a local profile's go to
     * whichever account signs in next.)
     */
    @Synchronized
    fun again(c: Context): Boolean {
        OffMain.check("WatchLink.again")
        val all = laterOf(c)
        if (all.isEmpty()) return true
        val session = DeviceKeys(c).session() ?: return false
        val left = all.filter { sealed ->
            try {
                val a = WaitingAdd.parse(Vault.open(sealed))
                val ours = a.user == session.userId || a.local && !session.local
                !ours || QuickAdds.add(c, a.title, "", "", a.at, a.id, a.list, a.start) != QuickAdds.Kept.Kept
            } catch (_: Vault.Gone) {
                false
            } catch (_: JSONException) {
                false
            } catch (e: Exception) {
                Log.w(TAG, "a task from the watch couldn't be opened: ${e::class.simpleName}")
                true
            }
        }
        if (left.size == all.size) return false
        // (Kept in both should the process die here: its id makes it one task.)
        prefs(c).edit().putString(LATER, JSONArray(left).toString()).commit()
        QuickAdds.write(c)
        return left.isEmpty()
    }

    /** What was added for the profile or account that's gone goes with it. */
    @Synchronized
    fun forgetLater(c: Context) {
        OffMain.check("WatchLink.forgetLater")
        val edit = prefs(c).edit().remove(LATER)
        // What came before the move is the old data's account's: not this one's while that still waits.
        if (!MoveGate.waits(c)) edit.remove(HELD)
        edit.commit()
    }

    /** Whether a task added on the watch is still to be handed on ([later]). */
    @Synchronized
    fun waits(c: Context): Boolean = laterOf(c).isNotEmpty()

    private fun laterOf(c: Context): List<String> = strings(c, LATER)

    private fun done(c: Context, m: WatchMessage, at: Long): Boolean {
        if (m.id.isEmpty() || DeviceKeys(c).session() == null) return true
        ReminderActions.run(c, AppViewModel.event("reminder", "done").put("now", at).put("id", m.id).put("occ", m.occ))
        return true
    }

    private fun seen(c: Context): List<String> = strings(c, SEEN)

    private fun strings(c: Context, key: String): List<String> = try {
        val a = JSONArray(prefs(c).getString(key, null) ?: "[]")
        (0 until a.length()).map(a::getString)
    } catch (_: JSONException) {
        emptyList()
    }

    @Synchronized
    private fun took(c: Context, qid: String) {
        prefs(c).edit().putString(SEEN, JSONArray((seen(c) + qid).takeLast(KEEP_SEEN)).toString()).commit()
    }
}
