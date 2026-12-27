package com.ensydo.nativeapp.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * A tag's colour as a dot, wherever a tag is shown or picked ([color] as stored: `blue`,
 * `hue:200`; null, not known yet: grey). The tag icon is for tags in general, never for one of them.
 */
@Composable
fun Dot(color: String?, modifier: Modifier = Modifier, size: Dp = DotSize.InLine, ink: Color? = null) {
    val c = LocalColors.current
    val fill = ink ?: color?.let(c::tint) ?: c.mutedForeground
    Canvas(modifier.size(size)) { drawCircle(fill) }
}

/** The dot's sizes. */
object DotSize {
    /** In a row's small line of details. */
    val Detail = 6.dp

    /** In a chip or a line of text. */
    val InLine = 8.dp

    /** In a row to pick from, in its icon's place. */
    val Row = 10.dp
}
