package com.ensydo.wear

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * What the phone sends the watch: its view of the snapshot (the phone's WatchView.kt, which has
 * the shape). Read leniently: a field the watch doesn't know is skipped, a missing one is empty.
 */
data class PhoneView(
    /** The phone app has data, with an account or in local mode (else: "Open Ensydo on your phone") */
    val ready: Boolean,
    val today: List<Task>,
    val upcoming: List<Task>,
    /** The Inbox's open tasks; null from older phone apps, which don't send them */
    val inbox: List<Task>?,
    val lists: List<TaskList>,
) {
    data class Task(
        val id: String,
        val title: String,
        /** A time ("9:00"), or how late ("2 days ago"), or "" */
        val due: String,
        val late: Boolean,
        val priority: Int,
        /** The occurrence a tick is for (the start date, "" without one) */
        val occ: String,
        /** Upcoming's day, "YYYY-MM-DD" ("" in Today) */
        val date: String,
        /** The details: the description's start ("" without one) */
        val notes: String = "",
        /** …the checklist's first lines */
        val checklist: List<Line> = emptyList(),
        /** …and how many lines it has, how many are checked */
        val checklistDone: Int = 0,
        val checklistTotal: Int = 0,
    )

    data class Line(val text: String, val done: Boolean)

    data class TaskList(val id: String, val name: String, val inbox: Boolean)

    companion object {
        /** Nothing from the phone yet */
        val NONE = PhoneView(ready = false, today = emptyList(), upcoming = emptyList(), inbox = null, lists = emptyList())

        fun parse(json: String?): PhoneView? {
            if (json.isNullOrEmpty()) return null
            return try {
                val o = JSONObject(json)
                PhoneView(
                    ready = o.optBoolean("ready"),
                    today = tasks(o.optJSONArray("today")),
                    upcoming = tasks(o.optJSONArray("upcoming")),
                    inbox = o.optJSONArray("inbox")?.let { tasks(it) },
                    lists = (0 until (o.optJSONArray("lists")?.length() ?: 0)).mapNotNull { i ->
                        val l = o.getJSONArray("lists").optJSONObject(i) ?: return@mapNotNull null
                        val id = l.optString("id")
                        if (id.isEmpty()) null else TaskList(id, l.optString("name"), l.optBoolean("inbox"))
                    },
                )
            } catch (_: JSONException) {
                null
            }
        }

        private fun tasks(a: JSONArray?): List<Task> {
            if (a == null) return emptyList()
            return (0 until a.length()).mapNotNull { i ->
                val t = a.optJSONObject(i) ?: return@mapNotNull null
                val id = t.optString("id")
                if (id.isEmpty()) return@mapNotNull null
                Task(
                    id = id,
                    title = t.optString("title"),
                    due = t.optString("due"),
                    late = t.optBoolean("late"),
                    priority = t.optInt("priority", 0),
                    occ = t.optString("occ", ""),
                    date = t.optString("date", ""),
                    notes = t.optString("notes", ""),
                    checklist = t.optJSONArray("checklist")?.let { a ->
                        (0 until a.length()).mapNotNull { j -> a.optJSONObject(j)?.let { Line(it.optString("text"), it.optBoolean("done")) } }
                    } ?: emptyList(),
                    checklistDone = t.optJSONObject("checklistCount")?.optInt("done") ?: 0,
                    checklistTotal = t.optJSONObject("checklistCount")?.optInt("total") ?: 0,
                )
            }
        }
    }
}
