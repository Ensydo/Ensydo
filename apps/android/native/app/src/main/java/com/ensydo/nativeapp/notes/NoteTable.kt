package com.ensydo.nativeapp.notes

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.getValue
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.isShiftPressed
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.LocalColors

/**
 * The widths of a table's columns, in px, as a browser's automatic table layout gives them: each
 * column is as wide as its text ([wanted]) when the table fits in [available]; else the columns
 * that want less than their share keep their width, the others share what is left, none narrower
 * than [floor]. Wider than [available] in the end means the table scrolls sideways.
 */
internal fun fitColumns(wanted: IntArray, floor: Int, available: Int): IntArray {
    val out = IntArray(wanted.size) { maxOf(wanted[it], floor) }
    if (out.sum() <= available) return out
    var left = available
    var open = wanted.indices.toMutableList()
    while (open.isNotEmpty()) {
        val share = left / open.size
        val small = open.filter { out[it] <= share }
        if (small.isEmpty()) {
            open.forEach { out[it] = maxOf(share, floor) }
            break
        }
        small.forEach { left -= out[it] }
        open = open.filter { it !in small }.toMutableList()
    }
    return out
}

/**
 * A table as the web's editor draws it (`.tableWrapper`, `th`, `td` in layout.css): a grid of cells
 * with borders, a tinted header, scrolling sideways in its own box when wider than the note.
 * [cell] draws what is in a cell (its lines, which are fields); the grid draws the cell's look.
 * [selected]: the table is selected whole (Backspace after it), its cells tinted as selected text;
 * [cells], the range of its cells the core selected, likewise. A drag from one cell into another
 * (with a mouse, or a finger after a long press; a swipe scrolls) is [onDrag]'s, from the cell it
 * started in to the one under it (`[row, column]` each), as `prosemirror-tables`' drag is the web's;
 * without it the grid takes no pointer (nor [onShiftClick]).
 */
@Composable
internal fun NoteTableGrid(
    table: NoteTable,
    modifier: Modifier = Modifier,
    selected: Boolean = false,
    cells: NoteCellRange? = null,
    onDrag: ((List<Int>, List<Int>) -> Unit)? = null,
    onShiftClick: ((List<Int>) -> Boolean) = { false },
    cell: @Composable (NoteTableCell) -> Unit,
) {
    // Where the columns and rows start, from the last layout: what a drag finds its cell by.
    val grid = remember { GridLines() }
    val drag by rememberUpdatedState(onDrag)
    val shiftClick by rememberUpdatedState(onShiftClick)
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val viewport = constraints.maxWidth
        Box(
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .testTag("notes-table")
                .semantics { this.selected = selected },
        ) {
            val padX = NotesLook.cellPadX
            val padY = NotesLook.cellPadY
            Layout(
                content = {
                    table.cells.forEach { c ->
                        val inRange = cells?.has(table.path, c.row, c.col) == true
                        Box(
                            Modifier
                                .testTag("notes-cell-${c.row}-${c.col}")
                                .semantics { this.selected = selected || inRange }
                                .cellLook(c, table, selected || inRange)
                                .padding(horizontal = padX, vertical = padY),
                        ) { cell(c) }
                    }
                },
                // (A table only shown leaves the pointer to the selection of its text.)
                modifier = if (onDrag == null) Modifier else Modifier.pointerInput(table.path) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                        val start = grid.cellAt(down.position.x, down.position.y) ?: return@awaitEachGesture
                        // A click with Shift that makes a range of cells is the core's; the field doesn't see it.
                        if (currentEvent.keyboardModifiers.isShiftPressed && shiftClick(start)) {
                            down.consume()
                            do {
                                val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id }
                                change?.consume()
                            } while (change?.pressed == true)
                            return@awaitEachGesture
                        }
                        val mouse = down.type == PointerType.Mouse || down.type == PointerType.Stylus
                        var started = false
                        // A finger holds still for a long press first; one that moves before it scrolls.
                        var held = mouse
                        var last: List<Int>? = null
                        while (true) {
                            val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id } ?: break
                            if (!change.pressed || (!started && change.isConsumed)) break
                            if (!held) {
                                held = change.uptimeMillis - down.uptimeMillis >= viewConfiguration.longPressTimeoutMillis
                                if (!held && (change.position - down.position).getDistance() > viewConfiguration.touchSlop) break
                            }
                            val here = grid.cellAt(change.position.x, change.position.y)
                            if (!started && here != null && here != start) {
                                if (!held) break
                                started = true
                            }
                            if (!started) continue
                            change.consume()
                            if (here != null && here != last) {
                                last = here
                                drag?.invoke(start, here)
                            }
                        }
                    }
                },
            ) { measurables, _ ->
                val cols = table.cols
                val rows = table.rows
                val cells = table.cells
                val wanted = IntArray(cols)
                measurables.forEachIndexed { i, m ->
                    val c = cells.getOrNull(i) ?: return@forEachIndexed
                    if (c.col in 0 until cols) wanted[c.col] = maxOf(wanted[c.col], m.maxIntrinsicWidth(Constraints.Infinity))
                }
                val widths = fitColumns(wanted, NotesLook.cellMin.roundToPx() + (padX * 2).roundToPx(), viewport)
                val heights = IntArray(rows)
                measurables.forEachIndexed { i, m ->
                    val c = cells.getOrNull(i) ?: return@forEachIndexed
                    if (c.col in 0 until cols && c.row in 0 until rows) {
                        heights[c.row] = maxOf(heights[c.row], m.minIntrinsicHeight(widths[c.col]))
                    }
                }
                val xs = IntArray(cols + 1)
                for (k in 0 until cols) xs[k + 1] = xs[k] + widths[k]
                val ys = IntArray(rows + 1)
                for (k in 0 until rows) ys[k + 1] = ys[k] + heights[k]
                val placeables = measurables.mapIndexedNotNull { i, m ->
                    val c = cells.getOrNull(i) ?: return@mapIndexedNotNull null
                    if (c.col !in 0 until cols || c.row !in 0 until rows) return@mapIndexedNotNull null
                    Triple(c, m.measure(Constraints.fixed(widths[c.col], heights[c.row])), i)
                }
                grid.xs = xs
                grid.ys = ys
                layout(xs[cols], ys[rows]) {
                    placeables.forEach { (c, p, _) -> p.place(xs[c.col], ys[c.row]) }
                }
            }
        }
    }
}

/** A grid's column and row starts (and its ends), as laid out last. */
private class GridLines {
    var xs = IntArray(0)
    var ys = IntArray(0)

    /** The cell at [x], [y] (`[row, column]`), null outside the grid. */
    fun cellAt(x: Float, y: Float): List<Int>? {
        val col = (0 until xs.size - 1).firstOrNull { x >= xs[it] && x < xs[it + 1] } ?: return null
        val row = (0 until ys.size - 1).firstOrNull { y >= ys[it] && y < ys[it + 1] } ?: return null
        return listOf(row, col)
    }
}

/**
 * A cell's borders and header tint, drawn inside its bounds so nothing is cut off at the table's
 * edge; [selected], the text selection's colour over it.
 */
@Composable
private fun Modifier.cellLook(cell: NoteTableCell, table: NoteTable, selected: Boolean): Modifier {
    val c = LocalColors.current
    val selection = LocalTextSelectionColors.current.backgroundColor
    val lastCol = cell.col == table.cols - 1
    val lastRow = cell.row == table.rows - 1
    return drawBehind {
        if (cell.header) drawRect(c.muted.copy(alpha = 0.6f))
        if (selected) drawRect(selection)
        val w = 1.dp.toPx()
        drawRect(c.border, Offset.Zero, androidx.compose.ui.geometry.Size(size.width, w))
        drawRect(c.border, Offset.Zero, androidx.compose.ui.geometry.Size(w, size.height))
        if (lastCol) drawRect(c.border, Offset(size.width - w, 0f), androidx.compose.ui.geometry.Size(w, size.height))
        if (lastRow) drawRect(c.border, Offset(0f, size.height - w), androidx.compose.ui.geometry.Size(size.width, w))
    }
}
