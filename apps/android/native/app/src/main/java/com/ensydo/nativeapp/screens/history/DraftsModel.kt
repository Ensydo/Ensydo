package com.ensydo.nativeapp.screens.history

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/** A list as a draft names it: the Inbox, or a name (empty: "Untitled"). */
@Immutable
data class DraftList(val inbox: Boolean, val name: String)

/** What happened to a draft's task: moved (else deleted for good), by whom (empty: "Someone"; none: the user's other device), to which list; or [viewed]: still there, but its list may only be looked at. */
@Immutable
data class DraftFate(val moved: Boolean, val by: String?, val to: DraftList?, val viewed: Boolean = false)

/** A change kept here, as the core says it ([what]: title, body, checklist, files, completed, …). */
@Immutable
data class DraftChange(val what: String, val count: Int = 0, val text: String = "")

/** A draft as its note names it ([DraftsModel.kept]): its title (empty: "Untitled"), and whether its task was moved (else deleted), or is still there in a list to look at ([viewed]: that list's banner says it, [LookedNotice]). */
@Immutable
data class KeptDraft(val id: String, val title: String, val moved: Boolean, val viewed: Boolean = false)

/** What this device kept and has to tell: the drafts for Browse's row and their notes, and the banners of lists that may only be looked at now. */
@Immutable
data class KeptHere(val drafts: List<KeptDraft>, val looked: List<LookedNotice>)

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
                    fate = DraftFate(f.optBoolean("moved"), if (f.has("by")) f.optString("by") else null, list(f.optJSONObject("to")), f.optBoolean("viewed")),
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

        /** The drafts as Browse's row and a new one's note need them (the same screen, only id, title and fate). */
        fun kept(json: JSONObject): List<KeptDraft> {
            val a = json.optJSONArray("drafts") ?: return emptyList()
            return List(a.length()) { i ->
                val d = a.getJSONObject(i)
                KeptDraft(d.getString("id"), d.optString("title"), d.optJSONObject("fate")?.optBoolean("moved") == true, d.optJSONObject("fate")?.optBoolean("viewed") == true)
            }
        }

        fun here(json: JSONObject) = KeptHere(kept(json), LookedNotice.listOf(json))
    }
}
