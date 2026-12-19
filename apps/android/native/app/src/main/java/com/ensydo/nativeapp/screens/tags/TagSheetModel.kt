package com.ensydo.nativeapp.screens.tags

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/** A row of the tag sheet (the core's `TagPick`): a tag and what a tap on it does. */
@Immutable
data class TagPick(
    val tag: String,
    /** A palette colour's name. */
    val color: String,
    /** Every one of the tasks has it: ticked. */
    val on: Boolean,
    /** Some have it: "2/5" after it. */
    val trail: String?,
    /** A tap adds it (true), removes it (false), or does nothing (null: a full task). */
    val add: Boolean?,
)

/**
 * The tag sheet (the core's `{"screen":"tagPicker"}`, the web's `TagSheet`): the rows, the tags
 * on when it opened (sent back as `first`, so those stay on top), what's typed as a new tag and
 * whether it can be made.
 */
@Immutable
data class TagSheetModel(
    val ids: List<String>,
    val first: List<String>,
    val rows: List<TagPick>,
    val typed: String,
    val canCreate: Boolean,
) {
    companion object {
        fun parse(json: JSONObject): TagSheetModel {
            val rows = json.getJSONArray("rows")
            return TagSheetModel(
                ids = json.getJSONArray("ids").strings(),
                first = json.getJSONArray("first").strings(),
                rows = (0 until rows.length()).map { i ->
                    val r = rows.getJSONObject(i)
                    TagPick(
                        tag = r.getString("tag"),
                        color = r.optString("color"),
                        on = r.optBoolean("on"),
                        trail = r.optString("trail").takeUnless { r.isNull("trail") || it.isEmpty() },
                        add = if (r.isNull("add")) null else r.getBoolean("add"),
                    )
                },
                typed = json.optString("typed"),
                canCreate = json.optBoolean("canCreate"),
            )
        }

        /** The core's key for [ids]' sheet ([many]: the selection's) with [query] typed and [first] on top (null: just opened). */
        fun key(ids: List<String>, query: String, first: List<String>?, many: Boolean, draft: List<String>? = null): String =
            JSONObject().put("screen", "tagPicker").put("ids", JSONArray(ids)).put("query", query).put("many", many)
                .apply { if (first != null) put("first", JSONArray(first)) }
                .apply { if (draft != null) put("draft", JSONArray(draft)) }.toString()

        private fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }
    }
}
