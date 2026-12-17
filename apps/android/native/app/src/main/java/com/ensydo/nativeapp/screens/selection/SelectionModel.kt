package com.ensydo.nativeapp.screens.selection

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/**
 * The tasks selected for a bulk action, as the core's selection screen has them
 * (crates/ensydo-core/src/screens/selection.rs): the ones still there, in the order picked, their
 * list when they share one, how many are open, whether all are pinned, and whether some can turn
 * into a note (open tasks) or a task (notes).
 */
@Immutable
data class SelectionModel(
    val ids: List<String>,
    val listId: String?,
    val open: Int,
    val pinned: Boolean,
    val toNote: Boolean = false,
    val toTask: Boolean = false,
) {
    /** A row draws as selected when its id is here. */
    val picked: Set<String> = ids.toSet()

    companion object {
        fun parse(json: JSONObject): SelectionModel {
            val ids = json.getJSONArray("ids")
            return SelectionModel(
                ids = (0 until ids.length()).map { ids.getString(it) },
                listId = json.optString("listId").takeUnless { json.isNull("listId") || it.isEmpty() },
                open = json.optInt("open"),
                pinned = json.optBoolean("pinned"),
                toNote = json.optBoolean("toNote"),
                toTask = json.optBoolean("toTask"),
            )
        }

        /** The core's key for a selection of [ids]. */
        fun key(ids: List<String>): String =
            JSONObject().put("screen", "selection").put("ids", org.json.JSONArray(ids)).toString()
    }
}
