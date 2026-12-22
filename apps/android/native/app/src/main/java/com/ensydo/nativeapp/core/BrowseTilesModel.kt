package com.ensydo.nativeapp.core

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/**
 * What Browse's two tiles say in the new navigation (the core's `Tiles`,
 * crates/ensydo-core/src/screens/tiles.rs): how many routines the user has, how many today asks
 * for and how many of those are done, and the next event of today.
 */
@Immutable
data class BrowseTiles(
    val routines: Int,
    val due: Int,
    val done: Int,
    val calendars: Boolean = false,
    val next: NextEvent? = null,
    /** When the next event starts: a `tick` then. */
    val nextChangeAt: Long? = null,
) {
    companion object {
        const val KEY = """{"screen":"tiles"}"""

        fun parse(json: JSONObject): BrowseTiles = BrowseTiles(
            routines = json.getInt("routines"),
            due = json.getInt("due"),
            done = json.getInt("done"),
            calendars = json.getBoolean("calendars"),
            next = json.optJSONObject("next")?.let { NextEvent(it.getString("title"), it.getInt("start")) },
            nextChangeAt = if (json.isNull("nextChangeAt")) null else json.getLong("nextChangeAt"),
        )
    }
}

/** An event's title ('' if none) and when it starts, in minutes from midnight. */
@Immutable
data class NextEvent(val title: String, val start: Int)
