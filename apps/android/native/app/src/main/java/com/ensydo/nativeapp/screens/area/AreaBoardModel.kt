package com.ensydo.nativeapp.screens.area

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.board.BoardColumn
import com.ensydo.nativeapp.screens.board.BoardModel
import com.ensydo.nativeapp.screens.RowRefs
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.routines.ListRoutine
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONObject

/**
 * An area as a board as the core publishes it (crates/ensydo-core/src/screens/area.rs
 * `AreaBoardScreen`, the web's `AreaBoardView.svelte`): a column per list, in the sidebar's
 * order, each with that list's sections inside as its own board's columns, after the area's own
 * [routines] (the web's `ListHabits` with the area, its first column). Nothing is cut,
 * sorted or grouped here: the core cuts a column at its first `COLUMN_CARDS` cards and counts
 * the rest ([AreaColumn.more]).
 */
@Immutable
data class AreaBoardModel(
    val id: String,
    val name: String,
    val options: ListOptions,
    val columns: List<AreaColumn>,
    /** The area's own routines (the core's `routines`): none while the filter's Types hides them. */
    val routines: List<ListRoutine> = emptyList(),
    /** The day it was built for: the day its routines' checks check in. */
    val today: String = "",
    /** When that day ends (ms): the core is ticked then, so its routines move on to the next day. */
    val nextDayAt: Long? = null,
) {
    companion object {
        fun parse(json: JSONObject): AreaBoardModel {
            val linked = RowRefs.of(json)
            val cs = json.getJSONArray("columns")
            return AreaBoardModel(
                json.getString("id"),
                json.getString("name"),
                ListModel.optionsOf(json.getJSONObject("options")),
                (0 until cs.length()).map { i ->
                    val c = cs.getJSONObject(i)
                    val (hasSections, parts) = BoardModel.columnsOf(c, linked)
                    AreaColumn(
                        c.getString("id"),
                        c.getString("name"),
                        c.optJSONObject("icon")?.let(::listGlyph),
                        if (c.isNull("color")) null else c.optString("color").ifEmpty { null },
                        c.getInt("open"),
                        hasSections,
                        parts,
                        c.optInt("more"),
                        lookOnly = c.optBoolean("lookOnly"),
                    )
                },
                routines = ListRoutine.parseAll(json.optJSONArray("routines")),
                today = json.optString("today"),
                nextDayAt = if (json.isNull("nextDayAt")) null else json.optLong("nextDayAt"),
            )
        }
    }
}

/**
 * A list's column on an area's board: its heading (which opens it, with its open count) over its
 * [parts], the tasks without a section first while there are any, then its sections; a part's
 * heading shows while the list [hasSections]. [more]: the cards the core left out past its cap,
 * which a "Show n more" row at the column's end opens the list for.
 */
@Immutable
data class AreaColumn(
    val id: String,
    val name: String,
    val icon: ListGlyph?,
    val color: String?,
    val open: Int,
    val hasSections: Boolean,
    val parts: List<BoardColumn>,
    val more: Int = 0,
    /** The user may only look at it: + isn't let go in it. */
    val lookOnly: Boolean = false,
)
