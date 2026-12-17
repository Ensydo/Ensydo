package com.ensydo.nativeapp.notes

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.runtime.Composable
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
 * [selected]: the table is selected whole (Backspace after it), its cells tinted as selected text.
 */
@Composable
internal fun NoteTableGrid(table: NoteTable, modifier: Modifier = Modifier, selected: Boolean = false, cell: @Composable (NoteTableCell) -> Unit) {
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
                        Box(Modifier.cellLook(c, table, selected).padding(horizontal = padX, vertical = padY)) { cell(c) }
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
                layout(xs[cols], ys[rows]) {
                    placeables.forEach { (c, p, _) -> p.place(xs[c.col], ys[c.row]) }
                }
            }
        }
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
