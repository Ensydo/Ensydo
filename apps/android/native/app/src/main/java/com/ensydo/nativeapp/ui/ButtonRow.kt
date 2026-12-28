package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * Buttons side by side in equal parts of the width, all as tall as the tallest. A word is never
 * broken: where one is wider than its part (a narrow phone, large letters, German), fewer share a
 * row, always the same number in each, down to one under another. Use this, not a Row of weights.
 */
@Composable
internal fun ButtonRow(modifier: Modifier = Modifier, gap: Dp = 8.dp, content: @Composable () -> Unit) {
    Layout(content, modifier) { buttons, constraints ->
        val space = gap.roundToPx()
        // A text's least width is its longest word's.
        val widest = buttons.maxOfOrNull { it.minIntrinsicWidth(Constraints.Infinity) } ?: 0
        val width = if (constraints.hasBoundedWidth) constraints.maxWidth else buttons.size * widest + space * (buttons.size - 1).coerceAtLeast(0)
        val across = buttonsAcross(buttons.size, widest, width, space)
        val rows = buttons.chunked(across).map { row ->
            val part = (width - space * (across - 1)) / across
            val wants = row.map { it.maxIntrinsicHeight(part) }
            val height = wants.max()
            // Alike: as they are. A least height would fill the touch target around a button with the button.
            val least = if (wants.all { it == height }) 0 else height
            row.map { it.measure(Constraints(minWidth = part, maxWidth = part, minHeight = least)) }
        }
        val heights = rows.map { row -> row.maxOf { it.height } }
        layout(width, heights.sum() + space * (rows.size - 1).coerceAtLeast(0)) {
            var y = 0
            rows.forEachIndexed { r, row ->
                var x = 0
                for (p in row) {
                    p.placeRelative(x, y)
                    x += p.width + space
                }
                y += heights[r] + space
            }
        }
    }
}

/** How many of [count] buttons share a row of [width], so that each has room for [widest] and every row is full. */
internal fun buttonsAcross(count: Int, widest: Int, width: Int, gap: Int): Int =
    (count downTo 2).firstOrNull { count % it == 0 && widest <= (width - gap * (it - 1)) / it } ?: 1
