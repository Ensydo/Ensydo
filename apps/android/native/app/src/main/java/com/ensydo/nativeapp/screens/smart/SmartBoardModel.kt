package com.ensydo.nativeapp.screens.smart

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.board.BoardColumn
import com.ensydo.nativeapp.screens.board.BoardModel
import com.ensydo.nativeapp.screens.RowRefs
import com.ensydo.nativeapp.screens.list.ChipBar
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.DropSlot
import com.ensydo.nativeapp.screens.list.ListFilters
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.routines.ListRoutine
import com.ensydo.nativeapp.screens.tags.TagColour
import com.ensydo.nativeapp.screens.today.TodayEvents
import com.ensydo.nativeapp.screens.upcoming.UpcomingEvents
import com.ensydo.nativeapp.screens.view.groupHeadOf
import org.json.JSONObject

/**
 * A smart view as a board (Sk7dTdLv), as the core lays it out
 * (crates/ensydo-core/src/screens/smart_board.rs `SmartBoard`): [board] holds its columns (the
 * view's groups, Today's Pinned, Overdue and This Evening among them) and Today's routines, drawn
 * by the list board's columns; there's no Completed column, shown completed tasks are in the
 * columns. [doneCount] and [offersDone] are the Completed chip's; Today's [dayEvents] and Upcoming's
 * [weekEvents] go above the columns. Nothing is grouped here.
 */
// @feature:views.smart-board
@Immutable
data class SmartBoardModel(
    val board: BoardModel,
    val doneCount: Int,
    val offersDone: Boolean,
    /** A saved filter's name. */
    val name: String?,
    /** The date (`YYYY-MM-DD`): Today's routines check in on it. */
    val today: String = "",
    /** When the day changes (ms): the core is sent a `tick` then. */
    val nextDayAt: Long? = null,
    /** Today's: the calendars' events of the day, above the columns (the web's `ScheduleBlock`). */
    val dayEvents: TodayEvents? = null,
    /** Upcoming's: the calendars' events of the week by day, above the columns. */
    val weekEvents: UpcomingEvents? = null,
    /** Which view (the core's `of`, as JSON): a drop names the board it was on. */
    val of: String? = null,
    /** A tag's board: the tag's colour (its heading's icon is in it); null for the others. */
    val tagColor: TagColour? = null,
    /** What the filter bar offers: people and tags (the core's `filters`). */
    // @feature:tags.filter
    val filters: ListFilters = ListFilters(),
) {
    /** The filter bar above the columns: Completed is on or off (a board has no Completed section). */
    val chips: ChipBar get() = ChipBar(filters, doneCount, if (board.options.doneMode == DoneMode.Off) DoneMode.Off else DoneMode.Inline, offersDone, board = true)

    /** When the core wants a `tick` (ms): the day's end, or sooner when one of the events ends. */
    val nextTickAt: Long? get() = listOfNotNull(nextDayAt, dayEvents?.nextChangeAt, weekEvents?.nextChangeAt).minOrNull()

    companion object {
        fun parse(json: JSONObject): SmartBoardModel {
            val linked = RowRefs.of(json)
            val cs = json.getJSONArray("columns")
            val columns = (0 until cs.length()).map { i ->
                val c = cs.getJSONObject(i)
                val k = c.getJSONObject("key")
                val rows = ListModel.partRows(c.getJSONArray("rows"), linked)
                val count = c.optInt("count")
                val drops = c.optBoolean("drops")
                when (k.getString("kind")) {
                    "evening" -> BoardColumn("evening", null, PartHead.Group("evening", null, 0, 0, null, null), BoardModel.cards(rows), count, k.toString(), drops)
                    else -> {
                        val g = k.getJSONObject("group")
                        BoardColumn("group:$g", null, groupHeadOf(g, c), BoardModel.cards(rows), count, k.toString(), drops)
                    }
                }
            }
            val board = BoardModel(
                id = "",
                name = json.optString("name"),
                options = ListModel.optionsOf(json.getJSONObject("options")),
                hasSections = false,
                columns = columns,
                done = emptyList(),
                doneColumn = false,
                routines = ListRoutine.parseAll(json.optJSONArray("routines")),
            )
            return SmartBoardModel(
                board = board,
                doneCount = json.optInt("doneCount"),
                offersDone = json.optBoolean("offersDone", true),
                name = if (json.isNull("name")) null else json.optString("name"),
                today = json.optString("today"),
                nextDayAt = if (json.isNull("nextDayAt")) null else json.optLong("nextDayAt"),
                dayEvents = json.optJSONObject("dayEvents")?.let(TodayEvents::parse),
                weekEvents = json.optJSONObject("weekEvents")?.let(UpcomingEvents::parse),
                of = json.optJSONObject("of")?.toString(),
                // @feature:tags.view
                tagColor = TagColour.parse(json.optJSONObject("tagColor")),
                filters = ListFilters.parse(json.optJSONObject("filters")),
            )
        }
    }
}

/**
 * A card let go on a smart view's board (the core's batch `dropColumn`): task [id] out of column
 * [from] at [slot] (its part the key of the column it went in, its place among that one's cards
 * when it has one), on board [of] (the core's keys, as JSON); [with]: the other selected tasks
 * dragged along with it (the web's `#groupDroppedMany`).
 */
@Immutable
data class ColumnDrop(val id: String, val from: String, val slot: DropSlot, val of: String?, val with: List<String> = emptyList())
