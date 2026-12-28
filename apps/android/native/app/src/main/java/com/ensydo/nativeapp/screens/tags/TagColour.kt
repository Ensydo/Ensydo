package com.ensydo.nativeapp.screens.tags

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/**
 * A tag's colour as the core's tag view has it (`ViewScreen.tagColor`, `settings::TagColor`): the
 * one picked, or its automatic one ([picked] false); [auto]: the automatic one either way.
 */
// @feature:tags.view
@Immutable
data class TagColour(val color: String, val picked: Boolean, val auto: String = color) {
    /** What the colour picker starts from: the picked one, else none (automatic). */
    val stored: String? get() = color.takeIf { picked }

    companion object {
        /** The model's `tagColor`; null for a view that isn't a tag's. */
        fun parse(json: JSONObject?): TagColour? = json?.let { TagColour(it.getString("color"), it.optBoolean("picked"), it.getString("auto")) }
    }
}
