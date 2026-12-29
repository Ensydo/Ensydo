package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/**
 * The bottom bar trial ([DevSwitches.BarTrial]): Inbox, Today, Upcoming, Routines and
 * Browse, the same for everyone ([BarShape.five]); with it the way the owner picked to
 * Routines and the calendar (j8hF0ROI): circles in Today, a week and the calendar in Upcoming,
 * two tiles in Browse. Search is in every page's header
 * ([LocalPageSearch]) and at the top of Browse. Only here, not in the core: its bar screen has the
 * web's four slots (bar.rs `SLOT_COUNT`), and the trial leaves the stored ones as they are.
 */
object BarTrial {
    val PLACES = listOf(
        BarChoice("inbox", ChoiceKind.Inbox),
        BarChoice("today", ChoiceKind.View),
        BarChoice("upcoming", ChoiceKind.View),
        BarChoice("habits", ChoiceKind.Tool),
    )

    /** The place lit for the view [shown] where it isn't its own: the calendar belongs to Upcoming. */
    fun placeOf(shown: Route): String? = if (shown == Route.Calendar) "upcoming" else null
}

/** Opens search from a page's header; null: the header has no search button (the bar has Search). */
val LocalPageSearch = staticCompositionLocalOf<(() -> Unit)?> { null }

/** The bar as this device's Developer has it ([dev]): the new navigation's, its height, its labels, the gap round the current place. */
@Composable
fun barShape(dev: DevState = LocalDev.current): BarShape {
    val five = dev.isOn(DevSwitches.BarTrial)
    val labels = !dev.isOn(DevSwitches.BarLabels)
    val height = dev.value(DevSwitches.BarHeight)?.let { maxOf(it.dp, lowestBar(five, labels)) } ?: BarShape.usual(five)
    val gap = dev.value(DevSwitches.BarGap)?.let { minOf(it.dp, widestGap(height, labels)) } ?: Bar.usualGap(height)
    return BarShape(five, height, labels, gap = gap)
}

/** The widest gap round the current place's capsule here: with [labels], as wide as the names fit in it at the phone's text size. */
@Composable
fun widestGap(height: Dp, labels: Boolean): Dp = Bar.widestGap(height, if (labels) barNameHeight() else null)

/** The lowest the bar can be here, in whole dp: with [labels], as low as they fit at the phone's text size. */
@Composable
fun lowestBar(five: Boolean, labels: Boolean): Dp {
    if (!labels) return Bar.LOWEST
    return ceil(Bar.lowest(five, barNameHeight()).value).dp
}

/**
 * How high Browse opens, from the screen's bottom (px): [share] percent of the screen's height
 * [h], but room for its head and a row or two, more with large text; null: the old navigation's.
 */
internal fun browseHalf(h: Float, status: Float, px: Float, fontScale: Float, share: Int?): Float =
    min(h - status - 16f * px, if (share == null) max(h * 0.6f, 440f * px) else max(h * share / 100f, 320f * fontScale * px))
