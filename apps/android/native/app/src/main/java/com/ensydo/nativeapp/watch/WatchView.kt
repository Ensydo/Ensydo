package com.ensydo.nativeapp.watch

import android.content.Context
import android.text.format.DateFormat
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.RowWords
import org.json.JSONArray
import org.json.JSONObject

/**
 * What the watch app (Wear OS, `apps/android/android/wear`) shows: the core's `watch` screen
 * (crates/ensydo-core/src/screens/watch.rs) in the shape both sides keep to since the Capacitor
 * app's WatchView.kt; the watch's copy is its `PhoneView.kt`. The core picks, orders and cuts the
 * tasks; this has the words.
 *
 * `{ v, ready, today: [task], upcoming: [task + date], inbox: [task], lists: [{ id, name, inbox }] }`,
 * a task `{ id, title, due, late, priority, occ, notes?, checklist?: [{ text, done }],
 * checklistCount?: { done, total } }`. `ready`: this phone has an account or a profile of its own.
 */
object WatchView {
    /** The core's screen. */
    const val KEY = """{"screen":"watch"}"""
    private const val VERSION = 1

    /** A DataItem holds 100 KB, with room for what's around the view. */
    const val MAX_BYTES = 95_000

    /** Nobody is signed in here: the watch says so. */
    fun signedOut(): JSONObject = view(false, JSONArray(), JSONArray(), JSONArray(), JSONArray())

    /** The view of the core's [model]; [done]: a task's occurrence was ticked and isn't written yet. */
    fun of(c: Context, model: WatchModel, done: (id: String, occ: String) -> Boolean): JSONObject {
        val words = RowWords.of(c, DateFormat.is24HourFormat(c))
        fun tasks(of: List<WatchTask>, dated: Boolean = false, day: Boolean = false): JSONArray {
            val out = JSONArray()
            for (t in of) if (!done(t.id, t.occ)) out.put(task(c, t, words, dated, day))
            return out
        }
        val lists = JSONArray()
        for (l in model.lists) lists.put(list(c, l))
        return fit(view(true, tasks(model.today), tasks(model.upcoming, dated = true), tasks(model.inbox, day = true), lists))
    }

    private fun view(ready: Boolean, today: JSONArray, upcoming: JSONArray, inbox: JSONArray, lists: JSONArray): JSONObject =
        JSONObject().put("v", VERSION).put("ready", ready).put("today", today).put("upcoming", upcoming).put("inbox", inbox).put("lists", lists)

    /** [day]: its date is said whole; else only the time, and the day too of a late one. */
    private fun task(c: Context, t: WatchTask, words: RowWords, dated: Boolean, day: Boolean): JSONObject {
        val due = when {
            t.due == null -> ""
            day || t.late -> words.due(t.due)
            else -> t.due.time?.let(words::time).orEmpty()
        }
        val out = JSONObject().put("id", t.id).put("title", t.title.ifEmpty { c.getString(R.string.untitled) })
            .put("due", due).put("late", t.late).put("priority", t.priority).put("occ", t.occ)
        if (dated && t.due != null) out.put("date", t.due.date)
        if (t.notes.isNotEmpty()) out.put("notes", t.notes)
        t.checklist?.let { k ->
            out.put("checklist", k.lines)
            out.put("checklistCount", JSONObject().put("done", k.done).put("total", k.total))
        }
        return out
    }

    private fun list(c: Context, l: WatchList): JSONObject {
        val name = if (l.inbox) c.getString(R.string.list_inbox) else l.name.ifEmpty { c.getString(R.string.untitled) }
        val area = l.area?.let {
            when (it.kind) {
                "named" -> it.name
                "sharedWithYou" -> c.getString(R.string.area_shared_with_you)
                else -> c.getString(R.string.area_default)
            }
        }
        return JSONObject().put("id", l.id).put("name", if (area.isNullOrEmpty()) name else "$area › $name").put("inbox", l.inbox)
    }

    /**
     * Under [MAX_BYTES] of UTF-8: rows go from the end of the Inbox, then Upcoming, then Today
     * (long non-Latin titles take 3 bytes a character).
     */
    private fun fit(view: JSONObject): JSONObject {
        fun bytes(o: JSONObject) = o.toString().toByteArray(Charsets.UTF_8).size
        var size = bytes(view)
        for (key in listOf("inbox", "upcoming", "today")) {
            val rows = view.getJSONArray(key)
            // Each with its comma, which the last one lacks: never counted as smaller than it is.
            while (size > MAX_BYTES && rows.length() > 0) size -= bytes(rows.remove(rows.length() - 1) as JSONObject)
        }
        return view
    }
}
