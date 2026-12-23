package com.ensydo.nativeapp.screens.history

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/** A list as a draft names it: the Inbox, or a name (empty: "Untitled"). */
@Immutable
data class DraftList(val inbox: Boolean, val name: String)

/** What happened to a draft's task: moved (else deleted for good), by whom (empty: "Someone"; none: the user's other device), to which list. */
@Immutable
data class DraftFate(val moved: Boolean, val by: String?, val to: DraftList?)

/** A change kept here, as the core says it ([what]: title, body, checklist, files, completed, …). */
@Immutable
data class DraftChange(val what: String, val count: Int = 0, val text: String = "")

/** A draft's row (the core's `DraftRow`). */
@Immutable
data class DraftRowModel(
    val id: String,
    val comment: Boolean,
    val title: String,
    val list: DraftList?,
    val fate: DraftFate,
    val day: String,
    val days: Long,
    val thisYear: Boolean,
    val time: String,
    val changes: List<DraftChange>,
)

/** History's Drafts over the core's `drafts` screen ([parse]), newest first. */
@Immutable
data class DraftsModel(val inbox: String?, val drafts: List<DraftRowModel>) {
    companion object {
        private fun list(o: JSONObject?): DraftList? = o?.let { DraftList(it.optBoolean("inbox"), it.optString("name")) }

        fun parse(json: JSONObject): DraftsModel {
            val a = json.optJSONArray("drafts")
            val rows = (0 until (a?.length() ?: 0)).map { i ->
                val d = a!!.getJSONObject(i)
                val f = d.getJSONObject("fate")
                val c = d.optJSONArray("changes")
                DraftRowModel(
                    id = d.getString("id"),
                    comment = d.optBoolean("comment"),
                    title = d.optString("title"),
                    list = list(d.optJSONObject("list")),
                    fate = DraftFate(f.optBoolean("moved"), if (f.has("by")) f.optString("by") else null, list(f.optJSONObject("to"))),
                    day = d.getString("day"),
                    days = d.optLong("days"),
                    thisYear = d.optBoolean("thisYear", true),
                    time = d.optString("time"),
                    changes = (0 until (c?.length() ?: 0)).map { j ->
                        val x = c!!.getJSONObject(j)
                        DraftChange(x.getString("what"), x.optInt("count"), x.optString("line").ifEmpty { x.optString("body") })
                    },
                )
            }
            return DraftsModel(json.optString("inbox").ifEmpty { null }, rows)
        }

        /** Whether there are drafts, for Browse's row (the same screen, only its length). */
        fun any(json: JSONObject): Boolean = (json.optJSONArray("drafts")?.length() ?: 0) > 0
    }
}
