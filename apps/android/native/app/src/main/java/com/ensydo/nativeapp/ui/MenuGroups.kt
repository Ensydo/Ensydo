package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

/** The line between two groups of a menu's rows: short of the menu's edges, as the owner allowed it (MGk4MvrT). */
@Composable
internal fun MenuLine(modifier: Modifier = Modifier) {
    HorizontalDivider(modifier.padding(horizontal = 12.dp, vertical = 4.dp), color = LocalColors.current.border)
}

/**
 * A menu's rows in [groups] with a [MenuLine] between them. A group whose rows aren't there now
 * (what a menu has depends on its page) takes no line, so none ever stands first, last or twice.
 */
@Composable
internal fun MenuGroups(vararg groups: @Composable () -> Unit) {
    val lines = @Composable { repeat(groups.size - 1) { MenuLine(Modifier.testTag("menu-line")) } }
    Layout(contents = groups.toList() + lines) { all, constraints ->
        val each = constraints.copy(minHeight = 0)
        val shown = all.dropLast(1).map { rows -> rows.map { it.measure(each) } }.filter { rows -> rows.any { it.height > 0 } }
        val between = all.last().take((shown.size - 1).coerceAtLeast(0)).map { it.measure(each) }
        val column = shown.flatMapIndexed { i, rows -> if (i == 0) rows else listOf(between[i - 1]) + rows }
        val width = (column.maxOfOrNull { it.width } ?: 0).coerceIn(constraints.minWidth, constraints.maxWidth)
        layout(width, column.sumOf { it.height }.coerceAtLeast(constraints.minHeight)) {
            var y = 0
            for (row in column) {
                row.placeRelative(0, y)
                y += row.height
            }
        }
    }
}
