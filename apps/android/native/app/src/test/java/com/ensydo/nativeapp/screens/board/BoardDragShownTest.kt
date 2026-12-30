package com.ensydo.nativeapp.screens.board

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import com.ensydo.nativeapp.screens.list.DropSlot
import org.junit.Assert.assertEquals
import org.junit.Test

/** Which of the core's next boards has a dropped card where it was let go ([BoardDrag.shownIn], muhl3Ke8). */
// @feature:board.cards
class BoardDragShownTest {
    private val any = sampleBoard.columns[0].cards[0]

    private fun column(key: String, vararg ids: String) =
        BoardColumn(key, key, null, ids.map { any.copy(row = any.row.copy(task = any.row.task.copy(id = it))) }, ids.size)

    /** Drops [id] of [from] at [slot], then takes the [next] boards: whether it still stays after each. */
    private fun stays(board: List<BoardColumn>, id: String, from: String, slot: Pair<String, String?>, vararg next: List<BoardColumn>): List<Boolean> {
        val drag = BoardDrag()
        drag.columns = board
        for (c in board) {
            drag.lists[c.key] = LazyListState()
            drag.bounds[c.key] = Rect(0f, 0f, 100f, 100f)
        }
        drag.lift(board.single { it.key == from }.cards.single { it.id == id }, from, Offset.Zero, Offset.Zero)
        drag.stay(BoardSlot(slot.first, DropSlot(slot.first, slot.second, 0, end = slot.second == null), 0f))
        drag.clear()
        return next.map {
            drag.shownIn(it)
            drag.dropped != null
        }
    }

    @Test
    fun intoAnotherColumnItStaysUntilItsThere() {
        val board = listOf(column("a", "x", "y"), column("b", "z"))
        val earlier = listOf(column("a", "w", "x", "y"), column("b", "z", "v"))
        assertEquals(listOf(true, false), stays(board, "x", "a", "b" to "z", earlier, listOf(column("a", "w", "y"), column("b", "x", "z", "v"))))
    }

    @Test
    fun upInItsOwnColumnItStaysUntilItsAboveTheCardItWasLetGoOver() {
        val board = listOf(column("a", "x", "y", "z"))
        assertEquals(listOf(true, false), stays(board, "z", "a", "a" to "y", listOf(column("a", "w", "x", "y", "z")), listOf(column("a", "w", "x", "z", "y"))))
    }

    @Test
    fun downInItsOwnColumnItStaysUntilItsUnderTheCardItWasLetGoUnder() {
        val board = listOf(column("a", "x", "y", "z"))
        assertEquals(listOf(true, false), stays(board, "x", "a", "a" to "z", listOf(column("a", "x", "y", "z", "w")), listOf(column("a", "y", "x", "z", "w"))))
        assertEquals(listOf(true, false), stays(board, "x", "a", "a" to null, listOf(column("a", "x", "y", "z", "w")), listOf(column("a", "y", "z", "w", "x"))))
    }

    /** On a board by tag a card is in the column of each of its tags. */
    @Test
    fun inBothColumnsAlreadyItStaysUntilItLeftTheOneItCameFrom() {
        val board = listOf(column("a", "x", "y"), column("b", "x"))
        assertEquals(listOf(true, false), stays(board, "x", "a", "b" to null, listOf(column("a", "x"), column("b", "x")), listOf(column("a"), column("b", "x"))))
    }

    @Test
    fun goneFromTheBoardItsPictureGoesToo() {
        assertEquals(listOf(false), stays(listOf(column("a", "x"), column("b", "z")), "x", "a", "b" to "z", listOf(column("a"), column("b", "z"))))
    }
}
