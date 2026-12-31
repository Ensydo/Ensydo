package com.ensydo.nativeapp.reminders

import android.content.Context
import android.content.SharedPreferences
import com.ensydo.nativeapp.core.OffMain
import java.io.IOException
import java.util.UUID
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * A reminder's buttons tapped and not yet written by a core (x9r0Vqk6): kept on disk before
 * anything else, so a process killed seconds after the tap loses no Done; a core writes them
 * ([ReminderActions]) and they go. Each is the core's `reminder` event as the button sent it
 * (ids, an occurrence's day, times: no titles), tried at most [MAX_TRIES] times.
 */
object PendingActions {
    private const val PREFS = "ensydo-reminder-actions"
    private const val LIST = "list"

    /** A core that failed it this often won't write it: it's dropped. */
    const val MAX_TRIES = 3

    /** How long one put off is quiet before the core wrote it. */
    private const val PUT_OFF_MS = 60 * 60_000L

    /** One tap: [qid] names it here only. */
    data class Entry(val qid: String, val event: JSONObject, val tries: Int)

    private fun prefs(c: Context): SharedPreferences = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** Keeps [event] (written to disk before this returns). */
    @Synchronized
    fun add(c: Context, event: JSONObject): Entry {
        OffMain.check("PendingActions.add")
        val e = Entry(UUID.randomUUID().toString(), event, 0)
        save(c, all(c) + e)
        return e
    }

    /** Keeps [event], one the Capacitor app hadn't applied, under its own [qid]: once, however often the move is tried. */
    @Synchronized
    fun adopt(c: Context, qid: String, event: JSONObject) {
        OffMain.check("PendingActions.adopt")
        val list = all(c).filterNot { it.qid == qid } + Entry(qid, event, 0)
        if (!prefs(c).edit().putString(LIST, encode(list)).commit()) throw IOException("a reminder's action couldn't be kept")
    }

    /** What's waiting, in the order tapped. */
    @Synchronized
    fun all(c: Context): List<Entry> {
        OffMain.check("PendingActions.all")
        return decode(prefs(c).getString(LIST, null))
    }

    /** Written: it goes. */
    @Synchronized
    fun remove(c: Context, qid: String) {
        OffMain.check("PendingActions.remove")
        val left = all(c)
        if (left.any { it.qid == qid }) save(c, left.filterNot { it.qid == qid })
    }

    /** About to be tried once more; one tried [MAX_TRIES] times goes instead. */
    @Synchronized
    fun tried(c: Context, qid: String) {
        OffMain.check("PendingActions.tried")
        save(c, all(c).mapNotNull { if (it.qid != qid) it else it.copy(tries = it.tries + 1).takeIf { e -> e.tries <= MAX_TRIES } })
    }

    /** The app opened before the answer came: that wasn't a try. */
    @Synchronized
    fun untried(c: Context, qid: String) {
        OffMain.check("PendingActions.untried")
        save(c, all(c).map { if (it.qid != qid) it else it.copy(tries = maxOf(0, it.tries - 1)) })
    }

    /** Signed out: nothing is written for the account that's gone. */
    @Synchronized
    fun clear(c: Context) {
        prefs(c).edit().clear().commit()
    }

    private fun save(c: Context, list: List<Entry>) {
        prefs(c).edit().putString(LIST, encode(list)).commit()
    }

    fun encode(list: List<Entry>): String =
        JSONArray(list.map { JSONObject().put("qid", it.qid).put("event", it.event).put("tries", it.tries) }).toString()

    fun decode(text: String?): List<Entry> {
        if (text == null) return emptyList()
        return try {
            val a = JSONArray(text)
            (0 until a.length()).mapNotNull { a.optJSONObject(it) }.mapNotNull { o ->
                val event = o.optJSONObject("event") ?: return@mapNotNull null
                Entry(o.optString("qid"), event, o.optInt("tries"))
            }
        } catch (_: JSONException) {
            emptyList()
        }
    }

    /** The occurrences (a task's id, the day) ticked off and not written yet. */
    fun done(c: Context): Set<Pair<String, String>> = done(all(c))

    private fun done(pending: List<Entry>) =
        pending.map { it.event }.filter { it.optString("event") == "done" }.map { it.optString("id") to it.optString("occ") }.toSet()

    /**
     * Of the kept [alarms], those a Done still waiting doesn't settle: a task's reminders of the
     * occurrence it was tapped on (its deadline's later that day, say) don't fire before the core
     * wrote it. A routine's Done checks in once (its goal may want more), so its own stay. One put
     * off doesn't ask again within the hour either, whether or not the core has written it by then.
     */
    fun unsettled(alarms: List<Alarm>, pending: List<Entry>): List<Alarm> {
        val done = done(pending)
        // (The last tap on a task counts: they're kept in the order they came.)
        val later = pending.map { it.event }.filter { it.optString("event") == "snooze" }
            .associate { it.optString("id") to it.optLong("now") }
        if (done.isEmpty() && later.isEmpty()) return alarms
        return alarms.filterNot { a ->
            val asksAgain = (a.asked?.times ?: 1) > 1
            (!a.habit && a.nudge == null && a.event == null && (a.id to a.occ) in done) ||
                (asksAgain && later[a.id]?.let { a.at < it + PUT_OFF_MS } ?: false)
        }
    }
}
