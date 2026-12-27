package com.ensydo.nativeapp.screens.selection

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.ui.dates.WhenModel
import org.json.JSONObject

/**
 * The tasks selected for a bulk action, as the core's selection screen has them
 * (crates/ensydo-core/src/screens/selection.rs): the ones still there, in the order picked, their
 * list when they share one, how many are open, whether all are pinned, whether some can turn
 * into a note (open tasks) or a task (notes), and the When picker's facts for all of them.
 */
@Immutable
data class SelectionModel(
    val ids: List<String>,
    val listId: String?,
    val open: Int,
    val pinned: Boolean,
    /** The priority every one of them has (0: none); null when they differ. */
    val priority: Int? = null,
    val toNote: Boolean = false,
    val toTask: Boolean = false,
    /** The When picker for all of them (nothing set, no tile on); null without one. */
    val dates: WhenModel? = null,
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
                priority = if (json.isNull("priority")) null else json.getInt("priority"),
                toNote = json.optBoolean("toNote"),
                toTask = json.optBoolean("toTask"),
                // The picker as a task card with nothing set has it.
                dates = json.optJSONObject("picker")?.takeIf { (it.optJSONArray("quick")?.length() ?: 0) > 0 }
                    ?.let { WhenModel.parse(JSONObject().put("row", JSONObject()).put("picker", it)) },
            )
        }

        /** The core's key for a selection of [ids]. */
        fun key(ids: List<String>): String =
            JSONObject().put("screen", "selection").put("ids", org.json.JSONArray(ids)).toString()
    }
}
