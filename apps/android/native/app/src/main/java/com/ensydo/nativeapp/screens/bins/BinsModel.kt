package com.ensydo.nativeapp.screens.bins

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONObject

/** A list in the Archive or the Trash (the core's `bins.rs` `BinList`). */
@Immutable
data class BinList(
    val id: String,
    /** As stored; empty: "Untitled". */
    val name: String,
    val icon: ListGlyph?,
    val color: String?,
    /** Its open tasks in the Archive; every one in the Trash. */
    val tasks: Int,
    /** In the Trash: whole days until it's deleted for good. */
    val daysLeft: Int?,
    /** In the Trash: the user owns it, so it can be deleted for good; else only left. */
    val owned: Boolean = false,
    /** The user may only look at it: no restoring it, nor out of the Archive. */
    val lookOnly: Boolean = false,
)

/** A task in the Trash (the core's `bins.rs` `BinTask`). */
@Immutable
data class BinTask(
    val id: String,
    /** As stored; empty: "Untitled". */
    val title: String,
    /** Its list's name; null: "a list". */
    val list: String?,
    /** Whole days until it's deleted for good. */
    val daysLeft: Int,
    /** The user may delete it for good, and restore it (not a viewer of its list). */
    val canPurge: Boolean = false,
)

/** The Archive's or the Trash's lists, and the Trash's tasks (the core's `archive` and `trash` screens), in its order. */
@Immutable
data class BinModel(
    val lists: List<BinList>,
    val tasks: List<BinTask> = emptyList(),
    /** The Trash: how many days what's deleted stays there (its note); null in the Archive. */
    val keepDays: Int? = null,
    /** The Trash: the tasks and lists Empty trash deletes for good (what the user may). */
    val emptyTasks: List<String> = emptyList(),
    val emptyLists: List<String> = emptyList(),
) {
    companion object {
        private fun ids(json: JSONObject, key: String) = json.optJSONArray(key)?.let { a -> List(a.length(), a::getString) }.orEmpty()

        /** Parses the core's model; off the main thread ([BinViewModel]). */
        fun parse(json: JSONObject): BinModel {
            val lists = json.getJSONArray("lists")
            return BinModel(
                (0 until lists.length()).map { i ->
                    val l = lists.getJSONObject(i)
                    BinList(
                        id = l.getString("id"),
                        name = l.optString("name"),
                        icon = l.optJSONObject("icon")?.let(::listGlyph),
                        color = l.optString("color").takeUnless { l.isNull("color") || it.isEmpty() },
                        tasks = l.optInt("tasks"),
                        daysLeft = if (l.has("daysLeft")) l.getInt("daysLeft") else null,
                        owned = l.optBoolean("owned"),
                        lookOnly = l.optBoolean("lookOnly"),
                    )
                },
                json.optJSONArray("tasks")?.let { tasks ->
                    (0 until tasks.length()).map { i ->
                        val t = tasks.getJSONObject(i)
                        BinTask(
                            id = t.getString("id"),
                            title = t.optString("title"),
                            list = t.optString("list").takeUnless { t.isNull("list") || it.isEmpty() },
                            daysLeft = t.optInt("daysLeft"),
                            canPurge = t.optBoolean("canPurge"),
                        )
                    }
                }.orEmpty(),
                keepDays = if (json.has("keepDays")) json.getInt("keepDays") else null,
                emptyTasks = ids(json, "emptyTasks"),
                emptyLists = ids(json, "emptyLists"),
            )
        }
    }
}
