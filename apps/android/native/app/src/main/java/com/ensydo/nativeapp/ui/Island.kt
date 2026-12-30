package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke

/**
 * A bottom island's surface over [area], its corners [radius]: the shadow, the ground and the fine edge. The nav pill's,
 * which grows into its cards ([fill]), and what floats in its place ([islandPill]).
 */
internal fun DrawScope.drawIsland(c: EnsydoColors, path: Path, area: Rect, radius: Float, fill: Color = c.island) {
    path.rewind()
    path.addRoundRect(RoundRect(area, CornerRadius(radius)))
    drawShadowLayers(c.shadowIsland, area.topLeft, area.size, radius)
    drawPath(path, fill)
    drawRoundRect(
        color = if (c.dark) c.islandEdge else c.ppLine,
        topLeft = Offset(area.left + 0.5f, area.top + 0.5f),
        size = Size(area.width - 1f, area.height - 1f),
        cornerRadius = CornerRadius(radius - 0.5f),
        style = Stroke(1f),
    )
}

/** The nav pill's surface for another bar in its place. */
@Composable
internal fun Modifier.islandPill(): Modifier {
    val c = LocalColors.current
    return drawWithCache {
        val path = Path()
        onDrawBehind { drawIsland(c, path, Rect(Offset.Zero, size), size.height / 2f) }
    }
}
