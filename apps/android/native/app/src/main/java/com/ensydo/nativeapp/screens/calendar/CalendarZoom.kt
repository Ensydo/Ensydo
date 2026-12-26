package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import kotlin.math.hypot
import kotlin.math.roundToInt

/** The most an hour of the time grid is zoomed to (the web's `ZOOM_MAX`, px there, dp here). */
internal const val ZOOM_MAX = 110f

/** How far TalkBack's Zoom in and Zoom out go each time. */
private const val ZOOM_STEP = 1.5f

/**
 * The time grid's hours zoom (vIohy5ee, the web's `calendar-page/zoom.ts`): an hour's height in
 * dp as pinched on this device, kept between launches ([CalendarRangeStore], the web's
 * `ensydo:calendar-phone-zoom`: a view setting of this device, not the account's), from all 24
 * hours on screen ([min], set by the grid from its height) to [ZOOM_MAX]. [settled]: the zoom
 * once a pinch ends, to keep.
 */
@Stable
class CalendarZoom(start: Float = HOUR.value, private val settled: (Float) -> Unit = {}) {
    private var kept by mutableFloatStateOf(start)

    /** All 24 hours on screen: the least an hour can be (dp). */
    var min by mutableFloatStateOf(0f)
        internal set

    /** An hour's height as shown. */
    val hour: Dp get() = kept.coerceIn(min.coerceAtMost(ZOOM_MAX), ZOOM_MAX).dp

    /** Zooms to [dp] an hour (the web's `zoomTo`: to a tenth, within [min] and [ZOOM_MAX]). */
    fun zoomTo(dp: Float) {
        kept = ((dp * 10).roundToInt() / 10f).coerceIn(min.coerceAtMost(ZOOM_MAX), ZOOM_MAX)
    }

    /** Two fingers are down: the zoom isn't [follow]ed meanwhile. */
    internal var pinching = false

    /** A pinch or a step ended: the zoom is kept. */
    fun settle() = settled(kept)

    /** The zoom kept changed (another calendar screen's pinch): shown here too, unless pinching. */
    fun follow(dp: Float) {
        if (!pinching) kept = dp
    }
}

/** The zoom the calendar screen keeps; none in previews and tests (each grid has its own then). */
internal val LocalCalendarZoom = staticCompositionLocalOf<CalendarZoom?> { null }

/** An hour's height as the time grid draws it now, for its parts (blocks, the now line). */
internal val LocalHour = compositionLocalOf { HOUR }

/** The hour under the fingers and where it is in the scroller, kept until the next layout. */
internal class PinchAnchor {
    var y = 0f
    var hour = 0f
    var pending = false

    /** An hour in px as last laid out. */
    var hourPx = 1f
}

/**
 * The hours' scroller zoomed by two fingers, around the point between them (the hour there stays
 * under them, the web's `pinchZoom`). One finger is left to the scroll, the taps and the drags;
 * two are taken before them (the initial pass), so a pinch neither scrolls nor drags nor swipes
 * the page. Put it before [scroll]'s `verticalScroll`: its layout puts the anchor's hour back
 * under the fingers in the same frame as the new height. TalkBack's way: [zoomActions], on nodes
 * it can focus (the hour labels).
 */
@Composable
internal fun Modifier.pinchHours(zoom: CalendarZoom, scroll: ScrollState, anchor: PinchAnchor): Modifier {
    val z by rememberUpdatedState(zoom)
    // The hour as this composition draws the hours. Android lays out before each touch, so a
    // layout can see a new zoom before the hours are composed at it (still their old height,
    // the scroll still held to the old end): the anchor waits for the layout of the taller or
    // shorter hours (bFgljmnr).
    val drawn = zoom.hour
    return this
        .pointerInput(scroll) {
            awaitEachGesture {
                awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                // At the pinch's start: the fingers' gap, the zoom, and the hour between them.
                var d0 = 0f
                var h0 = 0f
                var pair: Pair<Long, Long>? = null
                do {
                    val e = awaitPointerEvent(PointerEventPass.Initial)
                    val down = e.changes.filter { it.pressed }
                    if (down.size >= 2) {
                        val a = down[0].position
                        val b = down[1].position
                        val gap = hypot(a.x - b.x, a.y - b.y)
                        val ids = down[0].id.value to down[1].id.value
                        if (pair != ids) {
                            pair = ids
                            d0 = gap
                            h0 = z.hour.value
                            anchor.y = (a.y + b.y) / 2
                            anchor.hour = (anchor.y + scroll.value) / z.hour.toPx()
                            z.pinching = true
                        } else if (d0 > 0f) {
                            val before = z.hour
                            z.zoomTo(h0 * gap / d0)
                            // Clamped, nothing is laid out again: no anchor left for a later layout.
                            if (z.hour != before) anchor.pending = true
                        }
                        e.changes.forEach { it.consume() }
                    } else if (pair != null) {
                        pair = null
                        end(z)
                    }
                } while (e.changes.any { it.pressed })
                if (pair != null) end(z)
            }
        }
        .layout { measurable, constraints ->
            val placeable = measurable.measure(constraints)
            val px = drawn.toPx()
            val zoomed = px != anchor.hourPx
            anchor.hourPx = px
            // After the scroller measured its taller or shorter hours, before it's placed; only
            // when the hours did change since the last layout (an anchor left from a pinch that
            // ended where it began, or at a limit, moves nothing later), and not before they're
            // composed at the zoom.
            if (anchor.pending) {
                if (zoomed) scroll.dispatchRawDelta(anchor.hour * px - anchor.y - scroll.value)
                if (zoomed || drawn == zoom.hour) anchor.pending = false
            }
            layout(placeable.width, placeable.height) { placeable.place(0, 0) }
        }
}

/** A pinch ended: the zoom is kept (its last anchor still goes with the layout it's waiting for). */
private fun end(zoom: CalendarZoom) {
    zoom.pinching = false
    zoom.settle()
}

/** TalkBack's Zoom in and Zoom out, around the scroller's middle. */
@Composable
internal fun zoomActions(zoom: CalendarZoom, scroll: ScrollState, anchor: PinchAnchor): List<CustomAccessibilityAction> {
    val z by rememberUpdatedState(zoom)
    val zoomIn = stringResource(R.string.calendar_zoom_in)
    val zoomOut = stringResource(R.string.calendar_zoom_out)
    return remember(zoomIn, zoomOut, scroll, anchor) {
        listOf(
            CustomAccessibilityAction(zoomIn) { step(z, scroll, anchor, ZOOM_STEP) },
            CustomAccessibilityAction(zoomOut) { step(z, scroll, anchor, 1 / ZOOM_STEP) },
        )
    }
}

/** TalkBack's zoom: by [factor] around the scroller's middle. */
private fun step(zoom: CalendarZoom, scroll: ScrollState, anchor: PinchAnchor, factor: Float): Boolean {
    val before = zoom.hour.value
    anchor.y = scroll.viewportSize / 2f
    anchor.hour = (anchor.y + scroll.value) / anchor.hourPx
    zoom.zoomTo(before * factor)
    val moved = zoom.hour.value != before
    anchor.pending = moved
    zoom.settle()
    return moved
}
