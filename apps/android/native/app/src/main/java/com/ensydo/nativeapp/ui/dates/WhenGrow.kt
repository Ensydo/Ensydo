package com.ensydo.nativeapp.ui.dates

import androidx.compose.animation.core.animate
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.rememberScrollableState
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Velocity
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LocalSheetPull
import com.ensydo.nativeapp.ui.Motion
import com.ensydo.nativeapp.ui.settleMs
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Just off an end: from here on both parts are drawn, so the way between them can be measured. */
private const val OFF_END = 0.001f

/**
 * How far a sheet's page that opens small has grown to its full one: [at] 0 is small, 1 full. A finger
 * going up grows it before anything in it scrolls, one going down shrinks it once that is back at its
 * top; what's left of the way down is the sheet's, which closes. Let go of in between, it goes on in the
 * flick's direction, else to where it was unless that's a third of the way behind.
 */
@Stable
internal class SheetGrow(full: Boolean) : NestedScrollConnection {
    /** Where it rests, or is on its way to. */
    var open by mutableStateOf(full)
        private set
    var at by mutableFloatStateOf(if (full) 1f else 0f)
        private set
    val showsSmall by derivedStateOf { at < 1f }
    val showsFull by derivedStateOf { at > 0f }

    /** How much the full page's parts are seen on the way. */
    val fullSeen: Float get() = ((at - 0.1f) / 0.5f).coerceIn(0f, 1f)

    /** From small to full in px, as last measured; below 0: not both are drawn. */
    var way = -1f
    lateinit var scope: CoroutineScope
    var motion = Motion()
    var density = 1f
    private var settling: Job? = null

    fun grow() = go(true)

    private fun go(full: Boolean, v: Float = 0f) {
        open = full
        settling?.cancel()
        val end = if (full) 1f else 0f
        if (motion.reduced) {
            at = end
            return
        }
        settling = scope.launch {
            if (at == 1f - end) {
                at = abs(at - OFF_END)
                withFrameNanos { }
            }
            val ms = if (v == 0f) EnsydoTokens.duration.open else settleMs(abs(end - at) * max(way, 0f), v, density)
            animate(at, end, animationSpec = motion.tween(ms, easing = Ease.Sheet)) { x, _ -> at = x }
        }
    }

    /** The finger went [dy] (+ down): how much of it this took. */
    private fun drag(dy: Float): Float {
        settling?.cancel()
        if (way < 0f) {
            at = at.coerceIn(OFF_END, 1f - OFF_END)
            return dy
        }
        if (way == 0f) return 0f
        val was = at
        at = (was - dy / way).coerceIn(0f, 1f)
        return (was - at) * way
    }

    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset =
        if (source == NestedScrollSource.UserInput && available.y < 0f && at < 1f) Offset(0f, drag(available.y)) else Offset.Zero

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset =
        if (source == NestedScrollSource.UserInput && available.y > 0f && at > 0f) Offset(0f, drag(available.y)) else Offset.Zero

    override suspend fun onPreFling(available: Velocity): Velocity {
        if (at <= 0f || at >= 1f) {
            open = at >= 1f
            return Velocity.Zero
        }
        val v = available.y / 1000f
        go(if (abs(v) > 0.4f * density) v < 0f else if (open) at > 0.7f else at > 0.3f, v)
        return available
    }

    companion object {
        val Saver = Saver<SheetGrow, Boolean>({ it.open }, { SheetGrow(it) })
    }
}

@Composable
internal fun rememberSheetGrow(full: Boolean): SheetGrow {
    val grow = rememberSaveable(saver = SheetGrow.Saver) { SheetGrow(full) }
    grow.scope = rememberCoroutineScope()
    val motion = LocalMotion.current
    val density = LocalDensity.current.density
    SideEffect {
        grow.motion = motion
        grow.density = density
    }
    return grow
}

/** A drag up or down that starts here is [by]'s too, where nothing scrolls. */
@Composable
internal fun Modifier.pulls(by: NestedScrollConnection): Modifier = nestedScroll(by).scrollable(rememberScrollableState { 0f }, Orientation.Vertical)

/**
 * A page that opens small and grows ([grow]): [head] stays, under it [top], then [small] or, grown,
 * [full], which take each other's place on the way. The sheet's height is the finger's; what doesn't
 * fit it scrolls. A part that isn't seen isn't there, for TalkBack neither.
 */
@Composable
internal fun GrowingPage(
    grow: SheetGrow,
    head: @Composable ColumnScope.() -> Unit,
    top: @Composable ColumnScope.() -> Unit,
    small: @Composable ColumnScope.() -> Unit,
    full: @Composable ColumnScope.() -> Unit,
) {
    // The sheet's handle pulls it too.
    val pull = LocalSheetPull.current
    DisposableEffect(pull, grow) {
        pull?.value = grow
        onDispose { if (pull?.value === grow) pull.value = null }
    }
    Column(Modifier.fillMaxWidth().pulls(grow)) {
        head()
        val room = remember { mutableIntStateOf(Constraints.Infinity) }
        Layout(
            contents = listOf(
                { Column(Modifier.fillMaxWidth(), content = top) },
                { if (grow.showsSmall) Column(Modifier.fillMaxWidth().graphicsLayer { alpha = (1f - grow.at / 0.4f).coerceIn(0f, 1f) }, content = small) },
                { if (grow.showsFull) Column(Modifier.fillMaxWidth().graphicsLayer { alpha = grow.fullSeen }, content = full) },
            ),
            modifier = Modifier
                .layout { m, k ->
                    room.intValue = k.maxHeight
                    val p = m.measure(k)
                    layout(p.width, p.height) { p.place(0, 0) }
                }
                .verticalScroll(rememberScrollState()),
        ) { (tops, smalls, fulls), k ->
            val t = tops.first().measure(k)
            val s = smalls.firstOrNull()?.measure(k)
            val f = fulls.firstOrNull()?.measure(k)
            val rest = when {
                f == null -> s?.height ?: 0
                s == null -> f.height
                else -> {
                    // (Taller than the room it scrolls once it's there: until then only what shows counts.)
                    val seen = if (room.intValue == Constraints.Infinity) f.height else min(f.height, room.intValue - t.height)
                    val way = max(0, seen - s.height)
                    grow.way = way.toFloat()
                    s.height + (way * grow.at).roundToInt()
                }
            }
            if (s == null || f == null) grow.way = -1f
            layout(k.maxWidth, t.height + rest) {
                t.place(0, 0)
                s?.place(0, t.height)
                f?.place(0, t.height)
            }
        }
    }
}
