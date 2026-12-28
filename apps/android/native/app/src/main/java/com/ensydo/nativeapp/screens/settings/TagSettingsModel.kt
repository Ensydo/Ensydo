package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/** A tag in Settings → Tags (the core's `TagRow`). */
@Immutable
data class TagSetting(
    val tag: String,
    /** How many open tasks carry it. */
    val open: Int,
    /** Its colour: the one picked, or its automatic one. */
    val color: String,
    /** The colour was picked (else the picker shows Automatic). */
    val picked: Boolean,
    /** Its automatic colour, the picker's first swatch. */
    val auto: String = color,
)

/** The settings screen's `tags` (the core's `TagRow`s), by name. */
fun parseTagSettings(json: JSONObject): List<TagSetting> {
    val a = json.optJSONArray("tags") ?: return emptyList()
    return List(a.length()) { i ->
        val t = a.getJSONObject(i)
        TagSetting(t.getString("tag"), t.optDouble("open").toInt(), t.getString("color"), t.optBoolean("picked"), t.getString("auto"))
    }
}
