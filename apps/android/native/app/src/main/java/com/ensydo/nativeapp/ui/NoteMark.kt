package com.ensydo.nativeapp.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * A note's mark where a task has its checkbox (NoteMark.svelte): the box ([TaskBox]) as a page with
 * its top right corner folded down and three lines of text, in the open box's colours; a priority
 * colours it as it does the box.
 */
// @feature:notes.add
@Composable
fun NoteMark(priority: Int, modifier: Modifier = Modifier, size: Dp = 19.dp) {
    val c = LocalColors.current
    val coloured = c.priority(priority)
    Canvas(
        // Drawn solid and faded as one, so no spot where two strokes meet is darker.
        modifier.size(size).graphicsLayer {
            alpha = if (coloured == null) 0.30f else 1f
            compositingStrategy = CompositingStrategy.Offscreen
        },
    ) {
        val ink = coloured ?: c.foreground
        val s = this.size.minDimension
        val edge = 1.5.dp.toPx()
        val o = edge / 2f
        val r = s * 0.32f - o
        val u = s / 16f
        val fold = 4.5f * u
        val far = s - o
        val page = Path().apply {
            moveTo(o + r, o)
            lineTo(far - fold, o)
            lineTo(far, o + fold)
            lineTo(far, far - r)
            arcTo(Rect(far - 2 * r, far - 2 * r, far, far), 0f, 90f, false)
            lineTo(o + r, far)
            arcTo(Rect(o, far - 2 * r, o + 2 * r, far), 90f, 90f, false)
            lineTo(o, o + r)
            arcTo(Rect(o, o, o + 2 * r, o + 2 * r), 180f, 90f, false)
            close()
        }
        drawPath(page, ink, style = Stroke(edge, join = StrokeJoin.Round))
        val thin = Stroke(edge * 0.75f, cap = StrokeCap.Round, join = StrokeJoin.Round)
        val corner = Path().apply {
            val b = 1.5f * u
            moveTo(far - fold, o)
            lineTo(far - fold, o + fold - b)
            arcTo(Rect(far - fold, o + fold - 2 * b, far - fold + 2 * b, o + fold), 180f, -90f, false)
            lineTo(far, o + fold)
        }
        drawPath(corner, ink, style = thin)
        for ((y, end) in listOf(5.5f to 7.5f, 8.5f to 11.5f, 11.5f to 11.5f)) {
            drawLine(ink, Offset(4.5f * u, y * u), Offset(end * u, y * u), thin.width, StrokeCap.Round)
        }
    }
}
