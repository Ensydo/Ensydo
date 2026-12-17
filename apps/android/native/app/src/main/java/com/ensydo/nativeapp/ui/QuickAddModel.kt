package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/**
 * A run of a new task's title that quick add reads as its date, repeat or `{deadline}` (the core's
 * `QuickAddPreview.spans`, in UTF-16 units as Kotlin's strings): `FieldMarks.svelte`'s marks.
 */
@Immutable
data class QuickMark(val start: Int, val end: Int, val deadline: Boolean) {
    companion object {
        /** The marks of the core's quick add preview ([json]); none when it has none. */
        fun parse(json: String): List<QuickMark> {
            val spans = JSONObject(json).optJSONArray("spans") ?: return emptyList()
            return (0 until spans.length()).map { i ->
                val s = spans.getJSONObject(i)
                QuickMark(s.getInt("start"), s.getInt("end"), s.optBoolean("deadline"))
            }
        }
    }
}
