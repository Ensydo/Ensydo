package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.offset

/**
 * How much further from the screen's left and right edge the rows stand than usual
 * ([DevSwitches.ListMargin]). [Page] keeps it round everything under its header, so a row, a heading
 * or a gap needs nothing of its own; what goes from edge to edge undoes it ([toEdges]). 0 on a page
 * that isn't a list, on a board and in a header.
 */
val LocalListMargin = compositionLocalOf { 0.dp }

/** What's set on this device, over the usual margin. */
@Composable
fun listMargin(): Dp = (devValue(DevSwitches.ListMargin) - DevSwitches.ListMargin.usual).dp

/** As wide as the page again, inside its rows' [margin]. */
fun Modifier.toEdges(margin: Dp): Modifier = if (margin <= 0.dp) this else layout { m, k ->
    val side = margin.roundToPx()
    val p = m.measure(k.offset(horizontal = 2 * side))
    layout((p.width - 2 * side).coerceAtLeast(0), p.height) { p.place(-side, 0) }
}
