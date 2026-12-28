package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalWritten
import com.ensydo.nativeapp.ui.onlyDrawn
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

/**
 * A task's chip held and dragged (an all-day chip on Day and 3 days, a day's chip in the month):
 * the chip stays faded where it was and a copy follows the finger over the whole grid, the
 * [LiftOverlay] of the box [at] names. Where it's let go is the grid's to read: [finger], in that
 * box's coordinates. Positions are read in the layout phase, so a drag recomposes only when it
 * starts and ends. Let go where it moves to, the copy stays there until the core's new model has the
 * chip ([LiftSettles]).
 */
@Stable
internal class Lift {
    /** The overlay box's coordinates (set once it's placed). */
    var at: LayoutCoordinates? = null

    /** The chip held; none: nothing. */
    var item by mutableStateOf<MonthItem?>(null)
        private set

    /** [item] was let go and its move sent: it stays where it is until it's written. */
    var dropped by mutableStateOf(false)
        private set

    /** The chip under the finger: [item], not let go yet. */
    val held: MonthItem? get() = item.takeIf { !dropped }

    /** Let go on something that scrolls: how far that went since (px), null once the place is out of sight. */
    internal var along: (() -> Float?)? = null

    /** Let go, and its place scrolled away: its copy isn't there then, or it would take the touches of what it covers. */
    internal val outOfSight: Boolean by derivedStateOf { dropped && along?.let { it() == null } == true }

    /** The held chip's top left and size in the overlay box when it was lifted. */
    internal var from = Offset.Zero
    internal var size = IntSize.Zero

    /** Where in the chip the finger held it. */
    private var grab = Offset.Zero

    /** The finger's travel since. */
    internal var travel by mutableStateOf(Offset.Zero)

    /** The finger in the overlay box. */
    val finger: Offset get() = from + grab + travel

    internal fun lift(item: MonthItem, chip: LayoutCoordinates, grab: Offset) {
        drop()
        val box = at ?: return
        from = box.localPositionOf(chip, Offset.Zero)
        size = chip.size
        this.grab = grab
        travel = Offset.Zero
        this.item = item
    }

    /** Let go, and its move sent. */
    internal fun stay() {
        dropped = true
    }

    internal fun drop() {
        item = null
        dropped = false
        along = null
        travel = Offset.Zero
    }
}

/**
 * A task's chip that's held and dragged on [lift]: [aim] on each move and [drop] when let go
 * (whether it moved the task), with the chip that was lifted (not whatever sits in this place by then) and the finger in the
 * overlay box's coordinates. Held and let go without moving, nothing is dropped (the web's
 * `moved`): no write for a hold. Faded while it's held.
 */
@Composable
internal fun Modifier.lifts(item: MonthItem, lift: Lift, aim: (Offset) -> Unit, drop: (MonthItem, Offset) -> Boolean): Modifier {
    val haptic = LocalHapticFeedback.current
    val onAim by rememberUpdatedState(aim)
    val onDrop by rememberUpdatedState(drop)
    val now by rememberUpdatedState(item)
    // Kept across recompositions: placing the chip again may not come with one.
    val self = remember { arrayOfNulls<LayoutCoordinates>(1) }
    return this
        .onPlaced { self[0] = it }
        .alpha(if (lift.item?.key == item.key) 0.3f else 1f)
        .pointerInput(lift) {
            detectDragGesturesAfterLongPress(
                onDragStart = { at ->
                    self[0]?.let { lift.lift(now, it, at) }
                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                },
                onDragEnd = {
                    val held = lift.item
                    if (held != null && lift.travel.getDistance() > viewConfiguration.touchSlop && onDrop(held, lift.finger)) lift.stay() else lift.drop()
                },
                onDragCancel = { lift.drop() },
            ) { change, by ->
                change.consume()
                if (lift.item == null) return@detectDragGesturesAfterLongPress
                lift.travel += by
                onAim(lift.finger)
            }
        }
}

/**
 * Takes a dropped chip's copy away once the grid's next [model] is here, in the same frame, or, when
 * none comes (refused), a moment after the drop is written. Before what draws the chips.
 */
@Composable
internal fun LiftSettles(lift: Lift, model: Any) {
    remember(model) {
        if (lift.dropped) lift.drop()
        model
    }
    val written by rememberUpdatedState(LocalWritten.current)
    LaunchedEffect(lift.dropped) {
        if (!lift.dropped) return@LaunchedEffect
        written()
        delay(DROP_SETTLES_MS)
        if (lift.dropped) lift.drop()
    }
}

/** The held chip's copy under the finger, over the grid; draw it last in the box [Lift.at] names. */
@Composable
internal fun LiftOverlay(lift: Lift) {
    val item = lift.item?.takeUnless { lift.outOfSight } ?: return
    val c = LocalColors.current
    val size = with(LocalDensity.current) { androidx.compose.ui.unit.DpSize(lift.size.width.toDp(), lift.size.height.toDp()) }
    Box(
        Modifier
            .zIndex(2f)
            .offset { (lift.from + lift.travel).let { IntOffset(it.x.roundToInt(), (it.y + (lift.along?.invoke() ?: 0f)).roundToInt()) } }
            .graphicsLayer { alpha = if (lift.along?.let { it() == null } == true) 0f else 1f }
            .size(size)
            .onlyDrawn("calendar-lifted"),
    ) {
        Pill(
            item.title.ifEmpty { stringResource(R.string.untitled) },
            lookOf(c, item),
            item.done,
            RoundedCornerShape(2.dp),
            Modifier.size(size),
        )
    }
}
