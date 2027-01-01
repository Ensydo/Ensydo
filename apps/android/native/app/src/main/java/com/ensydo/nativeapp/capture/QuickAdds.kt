package com.ensydo.nativeapp.capture

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import com.ensydo.nativeapp.BuildConfig
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.core.Aside
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.reminders.ReminderWork
import com.ensydo.shared.Vault
import java.io.IOException
import java.util.UUID
import java.util.concurrent.Callable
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
 *
 * One typed while the old app's data is still moving ([MoveGate]) is sealed too, but whose it is
 * isn't known yet ([hold]): it goes to the account whose data that was ([claim]), and when nothing
 * says whose, the next one to sign in is asked ([offer]).
 */
object QuickAdds {
    private const val TAG = "EnsydoQuickAdd"
    private const val PREFS = "ensydo-quick-adds"

    /** Before the id of one typed during the move: nobody's yet ([hold], [claim]). */
    private const val HELD = "moving:"

    /** The write's time while the process still runs for the card that just closed. */
    private const val WRITE_MS = 9_000L

    /** How long Start syncing and a log-out wait for what's kept to be written. */
    const val HAND_OVER_MS = 10_000L

    /** What became of a task: [Kept] it will be written, [Later] once the old app's data is here ([hold]); else nothing was kept ([Moving]: that data isn't here yet, [MoveGate]). */
    enum class Kept { Kept, Later, Moving, SignedOut, Failed }

    /** One task: its [id], the [user] it's for, the core's [event]. */
    class Entry(val id: String, val user: String, val event: JSONObject) {
        /** [event] as it's sent now: its dates are read as of when it was typed (`typed`). */
        fun sent(): JSONObject = JSONObject(event.toString()).put("now", System.currentTimeMillis())
    }

    private fun prefs(c: Context): SharedPreferences = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** The profile leaves its store (Start syncing, [handOver]) or logs out: what's typed now would be left behind. */
    @Volatile
    private var held = false

    /** Whether the profile is leaving its store now (nothing is kept, [handOver]). */
    fun leaving(): Boolean = held

    /**
     * Before the profile leaves its store or the account logs out: from now on (until [release]) nothing is kept, and what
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
            val event = event(id, title, body, link, at, list, start)
            val sealed = Vault.seal(JSONObject().put("user", session.userId).put("event", event).toString(), first = false)
            // In one commit with the one it was offered as ([offer]), if it was: it's there once.
            if (prefs(c).edit().putString(id, sealed).remove(HELD + id).commit()) Kept.Kept else Kept.Failed
        } catch (e: Exception) {
            Log.w(TAG, "a quick add couldn't be kept: ${e::class.simpleName}")
            Kept.Failed
        }
    }

    /**
     * Keeps a task typed while the old app's data is still moving ([add] said [Kept.Moving]):
     * sealed with the key the old app left (none is made here: nothing may make one before the
     * move), and nobody's until the move is over ([claim]). Without that key nothing is kept.
     */
    @Synchronized
    private fun hold(c: Context, id: String, title: String, body: String, link: String, at: Long, list: String, start: String): Kept {
        OffMain.check("QuickAdds.hold")
        return try {
            val sealed = Vault.seal(JSONObject().put("event", event(id, title, body, link, at, list, start)).toString(), first = false)
            if (prefs(c).edit().putString(HELD + id, sealed).commit()) Kept.Later else Kept.Moving
        } catch (e: Exception) {
            Log.w(TAG, "a quick add couldn't be kept during the move: ${e::class.simpleName}")
            Kept.Moving
        }
    }

    /** Whose what was typed during the move is, seen from who is signed in now. */
    private enum class Whose { Theirs, Anothers, Unsaid }

    /**
     * The data's that moved: [Whose.Theirs] when it was [s]'s, account and server; [Whose.Anothers]
     * when it was another account's, or waits for one. [Whose.Unsaid] when nobody was signed in to
     * the old app, nobody could read who, or it was a profile on this phone that is no more.
     * Throws when it can't be read for now.
     */
    private fun whose(c: Context, s: Session): Whose {
        if (MoveGate.waits(c)) return if (MoveGate.waitsFor(c, s)) Whose.Theirs else Whose.Anothers
        val moved = MoveGate.moved(c) ?: return Whose.Unsaid
        val same = moved.owner == s.userId
        return when {
            // A profile's ID is made on its phone: it alone says so. Else the account's server isn't known.
            moved.server == null -> if (s.local && same) Whose.Theirs else Whose.Unsaid
            !s.local && same && MoveGate.sameServer(moved.server, s.server) -> Whose.Theirs
            else -> Whose.Anothers
        }
    }

    private fun heldKeys(c: Context): List<String> = prefs(c).all.keys.filter { it.startsWith(HELD) }

    /**
     * Gives the account signed in now what was typed while its data moved here ([hold]). Another
     * account never gets it, nor hears of it: it stays, sealed, for the one it was moved for. What's
     * nobody's for sure is asked about instead ([offer]). Whether one couldn't be opened for now (it stays).
     */
    private fun claim(c: Context, s: Session): Boolean {
        val keys = heldKeys(c)
        if (keys.isEmpty() || !MoveGate.settled(c)) return false
        val theirs = try {
            whose(c, s) == Whose.Theirs
        } catch (e: Exception) {
            Log.w(TAG, "whose the quick adds from the move are couldn't be read: ${e::class.simpleName}")
            return true
        }
        if (!theirs) return false
        var shut = false
        val edit = prefs(c).edit()
        for (key in keys) {
            try {
                val event = opened(c, key) ?: continue
                // In one commit: it's there once, whenever the process dies.
                edit.putString(key.removePrefix(HELD), Vault.seal(JSONObject().put("user", s.userId).put("event", event).toString(), first = false))
                edit.remove(key)
            } catch (e: Exception) {
                Log.w(TAG, "a quick add from the move couldn't be opened: ${e::class.simpleName}")
                shut = true
            }
        }
        return !edit.commit() || shut
    }

    /**
     * The event held under [key]; null when there's none, or this phone's key can't open it (it stays:
     * nobody was told), or no task is in it (it goes). Throws when it doesn't open for now.
     */
    private fun opened(c: Context, key: String): JSONObject? {
        val sealed = prefs(c).getString(key, null) ?: return null
        return try {
            JSONObject(Vault.open(sealed)).getJSONObject("event")
        } catch (_: Vault.Gone) {
            null
        } catch (_: JSONException) {
            null.also { prefs(c).edit().remove(key).commit() }
        }
    }

    /**
     * The oldest one typed during the move that nothing says whose it is, for the card to ask the
     * account signed in now: Save adds it to theirs, Back deletes it ([drop]), a tap beside the card
     * leaves it for the app's next start ([notNow]). Its id.
     */
    fun offer(c: Context): String? {
        OffMain.check("QuickAdds.offer")
        // After what the last card left to do ([drop]).
        return keeper.submit(Callable { next(c.applicationContext) }).get()
    }

    /** Those whose card was closed without an answer since the app started. */
    private val later = mutableSetOf<String>()

    @Synchronized
    private fun next(c: Context): String? = try {
        val keys = heldKeys(c)
        val s = if (keys.isEmpty() || held || !MoveGate.settled(c)) null else DeviceKeys(c).session()
        if (s == null || s.local && !ReminderActions.ownStore(DeviceKeys(c), s) || whose(c, s) != Whose.Unsaid) {
            null
        } else {
            keys.filterNot { it.removePrefix(HELD) in later }.mapNotNull { k -> opened(c, k)?.let { k to it.optLong("typed") } }.minByOrNull { it.second }?.first?.removePrefix(HELD)
        }
    } catch (e: Exception) {
        Log.w(TAG, "the quick adds from the move couldn't be looked at: ${e::class.simpleName}")
        null
    }

    /** The one [offer]ed, for the card, off the main thread ([then] is on [keeper]'s); null when it can't be shown. */
    fun offered(c: Context, id: String, then: (JSONObject?) -> Unit) {
        val app = c.applicationContext
        keeper.execute { then(if (next(app) == id) runCatching { opened(app, HELD + id) }.getOrNull() else null) }
    }

    /** The one [offer]ed isn't wanted: it goes. */
    fun drop(c: Context, id: String) {
        val app = c.applicationContext
        keeper.execute { synchronized(this) { prefs(app).edit().remove(HELD + id).commit() } }
    }

    /** The one [offer]ed is asked about again at the app's next start. */
    fun notNow(id: String) {
        keeper.execute { synchronized(this) { later += id } }
    }

    /** For tests: the app starts again. */
    @androidx.annotation.VisibleForTesting
    @Synchronized
    fun restarted() = later.clear()

    /** The core's event of a task typed [at]. */
    private fun event(id: String, title: String, body: String, link: String, at: Long, list: String, start: String): JSONObject {
        val event = AppViewModel.event("add", "quick").put("now", at).put("typed", at).put("id", id).put("title", title)
        if (body.isNotEmpty()) event.put("body", body)
        if (link.isNotEmpty()) event.put("link", link)
        if (list.isNotEmpty()) event.put("list", list)
        if (start.isNotEmpty()) event.put("orStart", start)
        return event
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

    /**
     * What waits for the account signed in now, oldest first; without one that cores of this
     * version died on [MAX_DEATHS] times ([died]) in the last [REST_MS]. All of it for a profile
     * that leaves its store ([handOver]): that can't wait a day, and the person is there.
     */
    fun waiting(c: Context): List<Entry> {
        OffMain.check("QuickAdds.waiting")
        val deaths = deaths(c)
        val now = System.currentTimeMillis()
        return look(c).first.filterNot { e ->
            val (times, at) = deathsOf(deaths, e.id) ?: return@filterNot false
            !held && times >= MAX_DEATHS && now - at in 0 until REST_MS
        }
    }

    /** How often a core may die with a task before that waits, and how long: it's kept, and tried once more after it. */
    private const val MAX_DEATHS = 2
    private const val REST_MS = 24 * 3_600_000L

    /** How often cores of this version died on [id], and when last; null for none (an update may have mended it). */
    private fun deathsOf(prefs: SharedPreferences, id: String): Pair<Long, Long>? {
        val (times, at, version) = prefs.getString(id, null)?.split(' ')?.mapNotNull(String::toLongOrNull)?.takeIf { it.size == 3 } ?: return null
        return (times to at).takeIf { version == BuildConfig.VERSION_CODE.toLong() }
    }

    /** By a task's id, how often a core died while it was being written, when last and in which version. */
    private fun deaths(c: Context): SharedPreferences = c.getSharedPreferences("$PREFS-died", Context.MODE_PRIVATE)

    /**
     * A core died of a bug (a panic) while writing [ids]: counted, on disk before this returns,
     * so a task that a core dies on doesn't end every core (and the app with it) that comes next.
     */
    @Synchronized
    fun died(c: Context, ids: List<String>) {
        OffMain.check("QuickAdds.died")
        val prefs = deaths(c)
        val at = System.currentTimeMillis()
        prefs.edit().apply {
            for (id in ids) putString(id, "${(deathsOf(prefs, id)?.first ?: 0) + 1} $at ${BuildConfig.VERSION_CODE}")
        }.commit()
    }

    /**
     * What waits for the account signed in now, oldest first, and whether there's one that
     * couldn't be opened for now (a Keystore that fails: it stays, whose it is isn't known).
     * Another account's stays for it; one this phone's key can't open any more, or with no task in it, goes.
     */
    @Synchronized
    private fun look(c: Context): Pair<List<Entry>, Boolean> {
        val none = emptyList<Entry>() to false
        if (prefs(c).all.isEmpty()) return none
        val session = DeviceKeys(c).session() ?: return none
        val user = session.userId
        var shut = claim(c, session)
        val kept = prefs(c).all.filterKeys { !it.startsWith(HELD) }
        val gone = mutableListOf<String>()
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
        if (deaths(c).contains(id)) deaths(c).edit().remove(id).commit()
    }

    /**
     * Logged out ([who] was signed in): nothing is written for the account that's gone. After its
     * session went. What was typed during the move ([hold]) goes with it when it was theirs or
     * nobody's; it stays while that isn't over (each try starts over with this, movein/Leftovers.kt),
     * when it's another account's, and when a profile only leaves its store ([handOver]).
     * What's kept for somebody else whose tasks were set aside here ([Aside.setAside]) waits for them.
     * (All do when it can't be said who that is: each is written only for the account it names.)
     * [all]: Delete everything.
     */
    @Synchronized
    fun clear(c: Context, who: Session? = null, all: Boolean = false) {
        OffMain.check("QuickAdds.clear")
        val stays = !all && (held || !MoveGate.settled(c) || anothers(c, who))
        val aside = if (all) emptySet() else runCatching { Aside.users(c) }.getOrNull()?.minus(setOfNotNull(who?.userId))
        prefs(c).edit().apply { prefs(c).all.keys.filterNot { if (it.startsWith(HELD)) stays else aside == null || isOf(c, it, aside) }.forEach(::remove) }.commit()
        // Of those that stay (set aside), how often a core died on them stays too.
        val left = prefs(c).all.keys
        deaths(c).edit().apply { deaths(c).all.keys.filterNot { it in left }.forEach(::remove) }.commit()
    }

    /** Whether the one kept under [key] is one of [users]' (so too when that can't be read for now). */
    private fun isOf(c: Context, key: String, users: Set<String>): Boolean = users.isNotEmpty() && try {
        JSONObject(Vault.open(prefs(c).getString(key, null).orEmpty())).optString("user") in users
    } catch (_: Vault.Gone) {
        false
    } catch (_: JSONException) {
        false
    } catch (_: Exception) {
        true
    }

    /** Whether what was typed during the move may be another account's than [who]'s. */
    private fun anothers(c: Context, who: Session?): Boolean = try {
        if (who != null) whose(c, who) == Whose.Anothers else MoveGate.waits(c) || MoveGate.moved(c) != null
    } catch (_: Exception) {
        true
    }

    private fun worker(name: String) = Executors.newSingleThreadExecutor { Thread(it, name).apply { isDaemon = true } }

    /** Apart from each other: the next card doesn't wait for the last one's write. */
    private val keeper = worker("ensydo-quick-keep")
    private val writer = worker("ensydo-quick-write")

    /** Keeps a task off the main thread, says so to [then] (on [keeper]'s thread), and has it written. [id]: the card's own, so saved twice it's one task; the kept one's when it was opened with that ([offer]). */
    fun save(c: Context, title: String, body: String, link: String, id: String = UUID.randomUUID().toString(), list: String = "", start: String = "", then: (Kept) -> Unit) {
        val app = c.applicationContext
        val at = System.currentTimeMillis()
        keeper.execute {
            val kept = add(app, title, body, link, at, id, list, start).let { if (it == Kept.Moving) hold(app, id, title, body, link, at, list, start) else it }
            then(kept)
            // (The move may have ended while it was being held, and looked for it already.)
            if (kept == Kept.Kept || kept == Kept.Later && MoveGate.settled(app)) write(app)
        }
    }

    /** Has what's kept written now, on [writer]'s thread, and by the job should this process die first. */
    fun write(c: Context) {
        val app = c.applicationContext
        ReminderWork.later(app)
        writer.execute { runCatching { ReminderActions.write(app, System.nanoTime() + WRITE_MS * 1_000_000) } }
    }
}
