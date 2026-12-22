package com.ensydo.nativeapp.screens.smart

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.board.BoardColumn
import com.ensydo.nativeapp.screens.board.BoardModel
import com.ensydo.nativeapp.screens.linkedTasks
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.routines.ListRoutine
import com.ensydo.nativeapp.screens.view.groupHeadOf
import org.json.JSONObject

/**
 * A smart view as a board (Sk7dTdLv), as the core lays it out
 * (crates/ensydo-core/src/screens/smart_board.rs `SmartBoard`): [board] holds its columns (the
 * view's groups, Today's Pinned, Overdue and This Evening among them) and Today's routines, drawn
 * by the list board's columns; there's no Completed column, shown completed tasks are in the
 * columns. [doneCount] and [offersDone] are the Completed chip's. Nothing is grouped here.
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
) {
    companion object {
        fun parse(json: JSONObject): SmartBoardModel {
            val linked = linkedTasks(json)
            val cs = json.getJSONArray("columns")
            val columns = (0 until cs.length()).map { i ->
                val c = cs.getJSONObject(i)
                val k = c.getJSONObject("key")
                val rows = ListModel.partRows(c.getJSONArray("rows"), linked)
                val count = c.optInt("count")
                when (k.getString("kind")) {
                    "evening" -> BoardColumn("evening", null, PartHead.Group("evening", null, 0, 0, null, null), BoardModel.cards(rows), count)
                    else -> {
                        val g = k.getJSONObject("group")
                        BoardColumn("group:$g", null, groupHeadOf(g, c), BoardModel.cards(rows), count)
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
            )
        }
    }
}
