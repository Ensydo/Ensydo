package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import com.ensydo.nativeapp.ui.dates.SheetGrow
import com.ensydo.nativeapp.ui.dates.pulls
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * A sheet, or one of its pages, as high as what's in it, that a finger going up takes to all of the
 * window's height ([grow]), and one going down back again and then closed: on the handle as anywhere
 * on it. [foot] (its main button) stays at the bottom; [body] scrolls where it doesn't fit, and then
 * there's nothing to grow. Each page of a [SheetPages] has one of its own round the same [grow], so
 * all of them are as high; [HandlePulls] goes once round them all.
 */
@Composable
internal fun GrowingSheet(grow: SheetGrow, foot: @Composable ColumnScope.() -> Unit = {}, body: @Composable ColumnScope.() -> Unit) {
    // (Only the page that shows says how far the finger goes: not one sliding off, nor the one a back gesture uncovers.)
    val shown = LocalPageShown.current
    Layout(
        contents = listOf(
            { Column(Modifier.fillMaxWidth(), content = body) },
            { Column(Modifier.fillMaxWidth(), content = foot) },
        ),
        modifier = Modifier.fillMaxWidth().pulls(grow),
    ) { (bodies, feet), k ->
        val f = feet.first().measure(k.copy(minHeight = 0))
        val b = bodies.first().measure(k.copy(minHeight = 0, maxHeight = if (k.hasBoundedHeight) max(0, k.maxHeight - f.height) else k.maxHeight))
        val own = b.height + f.height
        val way = if (k.hasBoundedHeight) max(0, k.maxHeight - own) else 0
        if (shown()) grow.way = way.toFloat()
        val h = own + (way * grow.at).roundToInt()
        layout(k.maxWidth, h) {
            b.place(0, 0)
            f.place(0, h - f.height)
        }
    }
}

/** The sheet's handle pulls [grow] too. */
@Composable
internal fun HandlePulls(grow: SheetGrow) {
    val pull = LocalSheetPull.current
    DisposableEffect(pull, grow) {
        pull?.value = grow
        onDispose { if (pull?.value === grow) pull.value = null }
    }
}
