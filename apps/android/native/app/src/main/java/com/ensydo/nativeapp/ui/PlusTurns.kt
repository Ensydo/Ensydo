package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.geometry.Rect
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

/** How near a board's side + turns it (dp), and how long it's held there before each turn. */
private const val SIDE = 32f
private const val HELD_MS = 450L

/** The side of [board] (the root's px) + is held at: -1 its left, 1 its right, 0 neither, nor where letting go wouldn't add to a column. */
internal fun Chrome.plusSide(board: Rect): Int {
    val d = plus
    val p = d.at ?: return 0
    if (d.over != null || !d.inList || plusDemo.playing || plusBeside(p) || plusHomeNear(p)) return 0
    return when {
        p.x < board.left + SIDE * d.px -> -1
        p.x > board.right - SIDE * d.px -> 1
        else -> 0
    }
}

/**
 * + held at a side of the [board] turns it by one column ([turn]: -1 back, 1 on) while there's one that
 * way ([can]), and again after another moment there. A turn begun ends, + let go or not, so the board
 * never stays between two; the rows part under the finger wherever it's by then.
 */
// @feature:tasks.add-drag-plus
@Composable
internal fun PlusTurns(ui: Chrome, scope: CoroutineScope, board: () -> Rect, can: (Int) -> Boolean, turn: suspend (Int) -> Unit) {
    val at by rememberUpdatedState(board)
    val may by rememberUpdatedState(can)
    val turns by rememberUpdatedState(turn)
    LaunchedEffect(ui, scope) {
        val side = derivedStateOf { ui.plusSide(at()).takeIf { it != 0 && may(it) } ?: 0 }
        snapshotFlow { side.value }.collectLatest { way ->
            while (way != 0) {
                delay(HELD_MS)
                // (All of it goes on when the finger leaves the side meanwhile: the columns still move under it.)
                scope.launch {
                    val turning = launch { turns(way) }
                    while (turning.isActive) {
                        withFrameNanos { }
                        ui.plusAim()
                    }
                    // (Where the last frame put the columns.)
                    withFrameNanos { }
                    ui.plusAim()
                }.join()
            }
        }
    }
}
