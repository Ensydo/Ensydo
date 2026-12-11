package com.ensydo.app

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The watch's side of the snapshot (Wear OS, the `:wear` module), and what the watch sends back.
 *
 * The watch has no account, no keys and no sync of its own: the phone's Play build sends it this
 * view of the snapshot over the Wearable Data Layer (Wear.kt, a DataItem at [PATH_VIEW]) after
 * every change, and the watch sends new tasks and ticks as messages ([PATH_ADD], [PATH_DONE]),
 * which go into the queue like quick add's and the widget's (Store.enqueue), so the background
 * runner applies them. Both sides keep to this shape; the watch's copy is wear's `PhoneView.kt`.
 *
 * - view: `{ v, ready, today: [task], upcoming: [task + date], inbox: [task], lists: [{ id, name, inbox }] }`,
 *   a task `{ id, title, due, late, priority, occ, notes?, checklist?: [{ text, done }],
 *   checklistCount?: { done, total } }` (the details: the description's start, the checklist's
 *   first lines); `ready`: the phone app has data (an account
 *   or local mode); what was ticked here and not applied yet
 *   is left out.
 * - add: `{ qid, title, list?, start? }` (the title is read as quick add: "~list", dates, "!high";
 *   `start`, "YYYY-MM-DD", is the date of the page it was added on, unless the title names one).
 * - done: `{ qid, id, occ }`.
 *
 * `qid` is the watch's ID for the action: it sends again until the phone took it, so the phone
 * keeps the last ones it took ([SEEN]) and takes each once.
 */
object WatchView {
    private const val TAG = "EnsydoWatch"
    const val PATH_VIEW = "/ensydo/snapshot"
    const val PATH_ADD = "/ensydo/add"
    const val PATH_DONE = "/ensydo/done"
    /** The watch asks for the view again (just installed, or it lost it) */
    const val PATH_HELLO = "/ensydo/hello"
    /** The phone app's capability (res/values/wear.xml in the Play build): where the watch sends */
    const val CAPABILITY_PHONE = "ensydo_phone"
    const val VERSION = 1
    /** A DataItem holds 100 KB at most: titles are cut, and so are long lists. */
    const val MAX_TITLE = 200
    const val MAX_TODAY = 60
    const val MAX_UPCOMING = 100
    const val MAX_INBOX = 60
    /** The details: the description's characters, the checklist's lines */
    const val MAX_NOTES = 201
    const val MAX_CHECKLIST = 4
    const val MAX_LISTS = 50
    /** A DataItem's 100 KB, with room for the DataMap around the view */
    const val MAX_BYTES = 95_000
    private const val SEEN = "watchSeen"
    private const val KEEP_SEEN = 200
    private val DATE = Regex("\\d{4}-\\d{2}-\\d{2}")

    /** The view of this phone's snapshot now. */
    fun build(c: Context): JSONObject = of(Store.snapshot(c)) { id, occ -> Reminders.isDone(c, id, occ) }

    /** The view of a snapshot; `done`: whether a task's occurrence was ticked here already. */
    fun of(snapshot: JSONObject, done: (String, String) -> Boolean): JSONObject {
        val out = JSONObject().put("v", VERSION)
        // Whether the phone app has data to show: the web code wrote a snapshot, with an account
        // or in local mode (no account, no server: the snapshot and queue work the same). Not
        // before the app was first set up, nor after a logout (Store.clear) until it writes again.
        val lists = snapshot.optJSONArray("lists")
        out.put("ready", lists != null)
        out.put("today", tasks(snapshot.optJSONArray("today"), MAX_TODAY, false, done))
        out.put("upcoming", tasks(snapshot.optJSONArray("upcoming"), MAX_UPCOMING, true, done))
        // Older phone apps have no Inbox in the snapshot: an empty page.
        out.put("inbox", tasks(snapshot.optJSONArray("inbox"), MAX_INBOX, false, done))
        val l = JSONArray()
        if (lists != null) for (i in 0 until minOf(lists.length(), MAX_LISTS)) {
            val list = lists.optJSONObject(i) ?: continue
            val area = list.optString("area")
            val name = list.optString("name").take(MAX_TITLE)
            l.put(
                JSONObject()
                    .put("id", list.optString("id"))
                    .put("name", if (area.isEmpty()) name else "$area › $name")
                    .put("inbox", list.optBoolean("inbox"))
            )
        }
        out.put("lists", l)
        fit(out)
        return out
    }

    /**
     * Under [MAX_BYTES] of UTF-8, which a DataItem holds: rows go from the end of the Inbox, then
     * Upcoming, then Today, until it fits (long non-Latin titles take 3 bytes a character).
     */
    private fun fit(out: JSONObject) {
        fun size() = out.toString().toByteArray(Charsets.UTF_8).size
        for (key in listOf("inbox", "upcoming", "today")) {
            val a = out.getJSONArray(key)
            while (a.length() > 0 && size() > MAX_BYTES) a.remove(a.length() - 1)
        }
    }

    private fun tasks(from: JSONArray?, max: Int, dated: Boolean, done: (String, String) -> Boolean): JSONArray {
        val out = JSONArray()
        if (from == null) return out
        for (i in 0 until from.length()) {
            if (out.length() >= max) break
            val t = from.optJSONObject(i) ?: continue
            val id = t.optString("id")
            val occ = t.optString("occ", "")
            if (id.isEmpty() || done(id, occ)) continue
            val row = JSONObject()
                .put("id", id)
                .put("title", t.optString("title").take(MAX_TITLE))
                .put("due", t.optString("due"))
                .put("late", t.optBoolean("late"))
                .put("priority", t.optInt("priority", 0))
                .put("occ", occ)
            if (dated) row.put("date", t.optString("date"))
            // The details screen's: shortened by the web code already, cut again to be sure
            val notes = t.optString("notes")
            if (notes.isNotEmpty()) row.put("notes", notes.take(MAX_NOTES))
            val lines = t.optJSONArray("checklist")
            if (lines != null && lines.length() > 0) {
                val l = JSONArray()
                for (j in 0 until minOf(lines.length(), MAX_CHECKLIST)) {
                    val line = lines.optJSONObject(j) ?: continue
                    l.put(JSONObject().put("text", line.optString("text").take(MAX_TITLE)).put("done", line.optBoolean("done")))
                }
                row.put("checklist", l)
                t.optJSONObject("checklistCount")?.let { row.put("checklistCount", JSONObject().put("done", it.optInt("done")).put("total", it.optInt("total"))) }
            }
            out.put(row)
        }
        return out
    }

    /**
     * A message from the watch. True when it was taken (or taken before), false when it isn't
     * one of ours or can't be read. `hello` asks for the view again: [republish] is called.
     */
    fun handle(c: Context, path: String, data: ByteArray, republish: () -> Unit = {}): Boolean {
        if (path == PATH_HELLO) {
            republish()
            return true
        }
        if (path != PATH_ADD && path != PATH_DONE) return false
        val m = try {
            JSONObject(String(data, Charsets.UTF_8))
        } catch (e: JSONException) {
            Log.w(TAG, "unreadable $path")
            return false
        }
        val qid = m.optString("qid")
        if (qid.isEmpty()) return false
        if (!firstTime(c, qid)) return true
        if (path == PATH_ADD) {
            val title = m.optString("title").trim()
            if (title.isEmpty()) return true
            val e = Store.entry("add", null).put("title", title).put("qid", qid)
            val list = m.optString("list")
            if (list.isNotEmpty()) e.put("list", list)
            val start = m.optString("start")
            if (DATE.matches(start)) e.put("orStart", start)
            Store.enqueue(c, e)
        } else {
            val id = m.optString("id")
            if (id.isEmpty()) return true
            Reminders.done(c, id, m.optString("occ", ""))
        }
        return true
    }

    /** Takes a watch action's ID; false if it was taken before (the watch sent it again). */
    @Synchronized
    private fun firstTime(c: Context, qid: String): Boolean {
        val prefs = Store.prefs(c)
        val seen = try {
            JSONArray(prefs.getString(SEEN, "[]"))
        } catch (_: JSONException) {
            JSONArray()
        }
        for (i in 0 until seen.length()) if (seen.optString(i) == qid) return false
        seen.put(qid)
        val keep = JSONArray()
        for (i in maxOf(0, seen.length() - KEEP_SEEN) until seen.length()) keep.put(seen.optString(i))
        prefs.edit().putString(SEEN, keep.toString()).commit()
        return true
    }
}
