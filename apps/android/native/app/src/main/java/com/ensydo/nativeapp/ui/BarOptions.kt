package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/** Opens search from a page's header; null: not now (signed out, or while tasks are selected). */
val LocalPageSearch = staticCompositionLocalOf<(() -> Unit)?> { null }

/** The bar as this device's Developer has it ([dev]): its height, its labels, the gap round the current place. */
@Composable
fun barShape(dev: DevState = LocalDev.current): BarShape {
    val labels = !dev.isOn(DevSwitches.BarLabels)
    val height = dev.value(DevSwitches.BarHeight)?.let { maxOf(it.dp, lowestBar(labels)) } ?: BarShape.USUAL
    val gap = dev.value(DevSwitches.BarGap)?.let { minOf(it.dp, widestGap(height, labels)) } ?: Bar.usualGap(height)
    return BarShape(height, labels, gap = gap)
}

/** The widest gap round the current place's capsule here: with [labels], as wide as the names fit in it at the phone's text size. */
@Composable
fun widestGap(height: Dp, labels: Boolean): Dp = Bar.widestGap(height, if (labels) barNameHeight() else null)

/** The lowest the bar can be here, in whole dp: with [labels], as low as they fit at the phone's text size. */
@Composable
fun lowestBar(labels: Boolean): Dp {
    if (!labels) return Bar.LOWEST
    return ceil(Bar.lowest(barNameHeight()).value).dp
}

/**
 * How high Browse opens, from the screen's bottom (px): [share] percent of the screen's height
 * [h], but room for its head and a row or two, more with large text.
 */
internal fun browseHalf(h: Float, status: Float, px: Float, fontScale: Float, share: Int): Float =
    min(h - status - 16f * px, max(h * share / 100f, 320f * fontScale * px))
