package com.ensydo.nativeapp.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ListProgress

/**
 * A list's progress pie (ListPie.svelte): a thin ring that fills as a wedge from the top,
 * clockwise, and a full dot when all is done. [progress] is the core's, label included. Drawn
 * still: it shows the numbers it's given, with no animation.
 */
// @feature:lists.progress
@Composable
fun ListPie(progress: ListProgress, tint: Color, modifier: Modifier = Modifier, size: Dp = 14.dp) {
    val sweep = progress.thousandths * 0.36f
    val label = stringResource(R.string.list_progress, progress.percent)
    Canvas(modifier.size(size).semantics { contentDescription = label }.testTag("list-progress")) {
        // The web's 14-unit viewBox, scaled to the size.
        val unit = this.size.minDimension / 14f
        val centre = Offset(this.size.width / 2, this.size.height / 2)
        drawCircle(tint.copy(alpha = tint.alpha * 0.55f), radius = 6.25f * unit, center = centre, style = Stroke(width = 1.25f * unit))
        val r = 3.75f * unit
        when {
            progress.full -> drawCircle(tint, radius = r, center = centre)
            sweep > 0f -> drawArc(
                tint,
                startAngle = -90f,
                sweepAngle = sweep,
                useCenter = true,
                topLeft = Offset(centre.x - r, centre.y - r),
                size = Size(r * 2, r * 2),
            )
        }
    }
}
