package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.upcoming.StripPull
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Grip
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.Motion
import com.ensydo.nativeapp.ui.tap
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The switch between views put away in Month, for a taller month (XZb9lxV5): how much of its row is
 * out. The other views always have it whole; Month opens as it was left ([hidden], which [keep]
 * keeps). Held by the place, so it goes on where another view's page takes over.
 */
@Stable
class ViewsFold(private val hidden: () -> Boolean, private val keep: (Boolean) -> Unit) {
    private var pull by mutableStateOf<StripPull?>(null)

    /** The view that showed last has a tab of its own: the pill glides from it to Month's. */
    private var tabbed = false

    /** A finger is on the handle. */
    private var held by mutableStateOf(false)

    /** 0: put away, 1: whole. Read it in layout or drawing only. */
    internal val at: Float get() = pull?.at ?: 1f

    /** Out, or on its way there. */
    internal val out: Boolean get() = pull?.open ?: true

    /** Nothing of the row is left, for a finger or TalkBack either. */
    internal val gone: Boolean by derivedStateOf { at == 0f && !held }

    /** The row's own height (px), as laid out. */
    internal fun tall(px: Int) {
        pull?.range = px.coerceAtLeast(1).toFloat()
    }

    /** As it is for the first page that shows, with no move; about [tall] px until it's laid out. */
    internal fun start(month: Boolean, tall: Float) {
        if (pull == null) pull = StripPull(!(month && hidden()), EnsydoTokens.duration.open, Ease.Menu).apply { range = tall }
    }

    /** Another view's page took over: Month's row goes once the pill has got there. */
    internal suspend fun enter(month: Boolean, tab: Boolean, motion: Motion) {
        // (Month may have gone with a finger on its handle, which then never lets go.)
        held = false
        val glides = tabbed
        tabbed = tab && !month
        val p = pull ?: return
        val out = !(month && hidden())
        if (p.open == out && p.at == (if (out) 1f else 0f)) return
        if (!out && glides) delay(motion.ms(EnsydoTokens.duration.open).toLong())
        p.go(out, motion)
    }

    internal suspend fun toggle(motion: Motion) {
        val p = pull ?: return
        keep(p.open)
        p.go(!p.open, motion)
    }

    internal suspend fun take() {
        held = true
        pull?.take()
    }

    internal fun drag(by: Float) {
        pull?.drag(by)
    }

    /** Taken away from the finger, as by a call or another view: back to where it was, which stays what's kept. */
    internal suspend fun drop(motion: Motion) {
        held = false
        pull?.let { it.go(it.open, motion) }
    }

    /** Let go [moved] px from where it was taken, at [velocity]: past [enough] or faster than [fling] the finger's way, else to the nearer end. */
    internal suspend fun let(moved: Float, velocity: Float, enough: Float, fling: Float, motion: Motion) {
        val p = pull ?: return
        val out = when {
            abs(moved) > enough -> moved > 0f
            abs(velocity) > fling -> velocity > 0f
            else -> p.at > 0.5f
        }
        held = false
        keep(!out)
        p.go(out, motion)
    }
}

/** A host's [switcher] in the header, for the [range] that shows; in Month its row can be put away by the handle under it. */
// @feature:calendar.views
@Composable
internal fun SwitcherRow(switcher: ViewSwitcher, range: CalendarRange, onPick: (CalendarRange) -> Unit) {
    val fold = switcher.fold
    if (fold == null) {
        switcher.content(range, onPick)
        return
    }
    val month = range == CalendarRange.Month
    val motion = LocalMotion.current
    val tall = with(LocalDensity.current) { ROW.toPx() }
    remember(fold) { fold.apply { start(month, tall) } }
    val tab = range in switcher.views
    LaunchedEffect(fold, month, tab) { fold.enter(month, tab, motion) }
    Column(Modifier.fillMaxWidth()) {
        if (!fold.gone) Box(Modifier.folds(fold)) { switcher.content(range, onPick) }
        if (month) FoldHandle(fold)
    }
}

/** The host's [row] over a page of its own (Upcoming's list), whole or coming back from Month's. */
@Composable
internal fun Unfolding(fold: ViewsFold, row: @Composable () -> Unit) {
    val motion = LocalMotion.current
    val tall = with(LocalDensity.current) { ROW.toPx() }
    remember(fold) { fold.apply { start(month = false, tall) } }
    LaunchedEffect(fold) { fold.enter(month = false, tab = true, motion) }
    if (!fold.gone) Box(Modifier.folds(fold)) { row() }
}

/** As much of it as is out, its lower end cut off and fading as it goes; read while it's laid out, so a pull composes nothing. */
private fun Modifier.folds(fold: ViewsFold) = this
    .graphicsLayer {
        val at = fold.at
        clip = at < 1f
        alpha = ((size.height - FADED.toPx()) / FADES.toPx()).coerceIn(0f, 1f).takeIf { at < 1f } ?: 1f
    }
    .layout { measurable, k ->
        val p = measurable.measure(k.copy(minHeight = 0, maxHeight = Constraints.Infinity))
        fold.tall(p.height)
        layout(p.width, (p.height * fold.at).roundToInt()) { p.place(0, 0) }
    }

/** The week strip's handle, for the row above it: pushed up it goes, pulled down it's back; a tap does either. */
@Composable
private fun FoldHandle(fold: ViewsFold) {
    val scope = rememberCoroutineScope()
    val motion = LocalMotion.current
    val placed = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val label = stringResource(if (fold.out) R.string.calendar_hide_views else R.string.calendar_show_views)
    Box(Modifier.fillMaxWidth().height(HANDLE), contentAlignment = Alignment.BottomCenter) {
        Box(
            // (More to the finger than the room it has: over the header's end and the page's start.)
            Modifier
                .overflowing()
                .tap { scope.launch { fold.toggle(motion) } }
                .pulls(fold, placed, scope, motion)
                .semantics { contentDescription = label }
                .testTag("calendar-views-handle"),
            contentAlignment = Alignment.Center,
        ) { Grip(width = 36.dp) }
    }
}

/** [TOUCH_WIDE] by [TOUCH_HIGH] around the middle of what it takes up, which is the grip's line only. */
private fun Modifier.overflowing() = layout { measurable, _ ->
    val p = measurable.measure(Constraints.fixed(TOUCH_WIDE.roundToPx(), TOUCH_HIGH.roundToPx()))
    val line = GRIP.roundToPx()
    layout(p.width, line) { p.place(0, (line - p.height) / 2) }
}

/** The finger's way on the screen: the handle goes along with it, so its own measure would say it hardly moved. */
private fun Modifier.pulls(fold: ViewsFold, placed: Array<LayoutCoordinates?>, scope: CoroutineScope, motion: Motion) = this
    .onPlaced { placed[0] = it }
    .pointerInput(fold, motion) {
        fun onScreen(at: Offset) = placed[0]?.takeIf { it.isAttached }?.localToRoot(at)?.y
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            val start = onScreen(down.position) ?: return@awaitEachGesture
            val speed = VelocityTracker().apply { addPosition(down.uptimeMillis, Offset(0f, start)) }
            var last = start
            var pulling = false
            try {
                while (true) {
                    val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                    // (Taken away from it, Compose lifts the finger itself, used up.)
                    if (!change.pressed && change.isConsumed) break
                    val y = onScreen(change.position) ?: break
                    speed.addPosition(change.uptimeMillis, Offset(0f, y))
                    if (!pulling && abs(y - start) > viewConfiguration.touchSlop) {
                        pulling = true
                        last = y
                        scope.launch { fold.take() }
                    }
                    if (pulling) {
                        fold.drag(y - last)
                        last = y
                        change.consume()
                    }
                    if (!change.pressed) {
                        if (pulling) {
                            val moved = y - start
                            val velocity = speed.calculateVelocity().y
                            pulling = false
                            scope.launch { fold.let(moved, velocity, ENOUGH.toPx(), FLING.toPx(), motion) }
                        }
                        break
                    }
                }
            } finally {
                if (pulling) scope.launch { fold.drop(motion) }
            }
        }
    }

/** The row is clear at [FADED] left of it, and there from [FADES] more. */
private val FADED = 12.dp
private val FADES = 40.dp

/** About how tall the row is. */
private val ROW = 52.dp

/** What the handle adds to the header, its line at the end of it. */
private val HANDLE = 12.dp
private val GRIP = 4.dp
private val TOUCH_WIDE = 96.dp
private val TOUCH_HIGH = 44.dp

/** From how far, or how fast (a second), it goes the finger's way. */
private val ENOUGH = 14.dp
private val FLING = 400.dp
