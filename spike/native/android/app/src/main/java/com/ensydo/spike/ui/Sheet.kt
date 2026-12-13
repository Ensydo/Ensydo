package com.ensydo.spike.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Outline
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.max
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.sqrt

/** A rounded rect at a given place inside the shaped element (for clips that move every frame). */
class RectShape(private val rect: Rect, private val radius: Float) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline =
        Outline.Rounded(RoundRect(rect.left, rect.top, rect.right, rect.bottom, radius, radius))
}

fun lerpRect(a: Rect, b: Rect, t: Float) = Rect(
    lerpF(a.left, b.left, t),
    lerpF(a.top, b.top, t),
    lerpF(a.right, b.right, t),
    lerpF(a.bottom, b.bottom, t),
)

/**
 * settleSheet (lib/sheet.ts): where a released sheet or card goes. [y] and [points] in px (+ down,
 * the largest point is closed), [v] in px/ms. A flick past 0.4 CSS px/ms goes to the next point in
 * its direction; otherwise it closes past 30 % of the way from the lowest open point to closed, else
 * it goes to the nearest open point.
 */
fun settlePoint(y: Float, v: Float, points: List<Float>, density: Float): Float {
    val sorted = points.distinct().sorted()
    val closed = sorted.last()
    val open = sorted.dropLast(1).ifEmpty { listOf(0f) }
    if (abs(v) > 0.4f * density) {
        return if (v > 0) {
            sorted.firstOrNull { it > y + 0.5f } ?: closed
        } else {
            sorted.lastOrNull { it < y - 0.5f } ?: sorted.first()
        }
    }
    val lowestOpen = open.last()
    if (y > lowestOpen + 0.3f * (closed - lowestOpen)) return closed
    return open.minByOrNull { abs(it - y) } ?: 0f
}

/** The settle's duration: clamp(200, |Δy|/|v| · 2, 300) ms, 300 for a slow release. */
fun settleMs(dy: Float, v: Float, density: Float): Int =
    if (abs(v) <= 0.05f * density) 300 else (abs(dy) / abs(v) * 2f).toInt().coerceIn(200, 300)

/**
 * A vertical finger drag with the web app's rules: a 6 dp slop, horizontal-dominant moves
 * ignored, 1:1 deltas, and a release velocity (px/ms) from the last 100 ms that is 0 if the finger
 * rested 80 ms before lifting.
 */
@Composable
fun Modifier.verticalFingerDrag(
    key: Any?,
    onStart: () -> Unit = {},
    onDelta: (Float) -> Unit,
    onEnd: (Float) -> Unit,
): Modifier {
    // The gesture loop outlives recompositions: it calls the latest lambdas.
    val start by rememberUpdatedState(onStart)
    val delta by rememberUpdatedState(onDelta)
    val end by rememberUpdatedState(onEnd)
    return this.pointerInput(key) { fingerDrag({ start() }, { delta(it) }, { end(it) }) }
}

private suspend fun androidx.compose.ui.input.pointer.PointerInputScope.fingerDrag(
    onStart: () -> Unit,
    onDelta: (Float) -> Unit,
    onEnd: (Float) -> Unit,
) {
    val slop = 6.dp.toPx()
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        val tracker = VelocityTracker()
        tracker.addPosition(down.uptimeMillis, down.position)
        var dragging = false
        var last = down.position
        var lastMoveAt = down.uptimeMillis
        var lastTime = down.uptimeMillis
        while (true) {
            val ev = awaitPointerEvent()
            val ch = ev.changes.firstOrNull { it.id == down.id } ?: break
            lastTime = ch.uptimeMillis
            if (!ch.pressed) break
            val total = ch.position - down.position
            if (!dragging) {
                if (ch.isConsumed) break
                if (abs(total.y) > slop || abs(total.x) > slop) {
                    if (abs(total.x) > abs(total.y)) break
                    dragging = true
                    last = ch.position
                    onStart()
                }
            } else {
                val dy = ch.position.y - last.y
                if (dy != 0f) lastMoveAt = ch.uptimeMillis
                last = ch.position
                onDelta(dy)
                ch.consume()
            }
            tracker.addPosition(ch.uptimeMillis, ch.position)
        }
        if (dragging) {
            val v = if (lastTime - lastMoveAt > 80) 0f else tracker.calculateVelocity().y / 1000f
            onEnd(v)
        }
    }
}

/**
 * The app's one bottom sheet (BottomSheet.svelte), floating: 12 dp from the sides, 26 dp corners,
 * a 1 px outline and the float-up shadow, a 20 dp handle row. Opens in 260 ms and closes in 220 ms
 * on the sheet curve; follows the finger 1:1 with a √ rubber band above its rest (≤ 40 dp); settles
 * by [settlePoint]; thuds on landing. The scrim follows the sheet's position.
 */
@Composable
fun EnsydoSheet(
    visible: Boolean,
    onDismiss: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = LocalColors.current
    val density = LocalDensity.current
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    // y: how far below its rest the sheet is drawn (px); closedY puts it fully off screen.
    val y = remember { Animatable(0f) }
    var shown by remember { mutableStateOf(false) }
    var heightPx by remember { mutableFloatStateOf(0f) }
    var measured by remember { mutableStateOf(false) }
    val insets = WindowInsets.navigationBars.asPaddingValues()
    val bottom = max(24.dp, insets.calculateBottomPadding() + 12.dp)
    val bottomPx = with(density) { bottom.toPx() }
    val closedY = heightPx + bottomPx + with(density) { 8.dp.toPx() }

    LaunchedEffect(visible) {
        if (visible) {
            shown = true
            if (measured) y.animateTo(0f, tween(260, easing = Ease.Sheet))
        } else if (shown) {
            y.animateTo(closedY, tween(220, easing = Ease.Sheet))
            shown = false
            measured = false
        }
    }
    LaunchedEffect(measured) {
        // The first frame after measuring: start fully off screen, then slide up.
        if (measured && visible) {
            y.snapTo(closedY)
            y.animateTo(0f, tween(260, easing = Ease.Sheet))
        }
    }
    if (!shown) return

    BackHandler(enabled = visible) { onDismiss() }

    BoxWithConstraints(Modifier.fillMaxSize()) {
        val screenH = constraints.maxHeight.toFloat()
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = if (!measured || closedY <= 0f) 0f else (1f - y.value / closedY).coerceIn(0f, 1f) }
                .background(c.sheetScrim)
                .pointerInput(Unit) {
                    awaitEachGesture {
                        awaitFirstDown(requireUnconsumed = false)
                        val up = waitForUpOrCancel()
                        if (up) onDismiss()
                    }
                },
        )
        val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .imePadding()
                .padding(start = 12.dp, end = 12.dp, bottom = bottom)
                .fillMaxWidth()
                .heightIn(max = with(density) { (screenH).toDp() } - status - 32.dp - bottom)
                .onSizeChanged {
                    heightPx = it.height.toFloat()
                    measured = true
                }
                .graphicsLayer {
                    translationY = if (measured) y.value else screenH
                }
                .drawShadowBehind(c, 26.dp)
                .background(c.popover, RoundedCornerShape(26.dp))
                .border(1.dp, c.outline, RoundedCornerShape(26.dp))
                .verticalFingerDrag(
                    key = Unit,
                    onDelta = { dy ->
                        scope.launch {
                            // 1:1 below the rest; above it a √ rubber band of at most 40 dp.
                            val raw = (if (y.value < 0f) -rubberInverse(-y.value, density.density) else y.value) + dy
                            y.snapTo(if (raw < 0f) -min(40f * density.density, sqrt(-raw / density.density) * 3f * density.density) else raw)
                        }
                    },
                    onEnd = { v ->
                        scope.launch {
                            val target = settlePoint(y.value.coerceAtLeast(0f), v, listOf(0f, closedY), density.density)
                            val ms = settleMs(target - y.value, v, density.density)
                            if (target >= closedY) {
                                onDismiss()
                            } else {
                                launch {
                                    delay((ms * 0.8f).toLong())
                                    haptics.thud()
                                }
                                y.animateTo(target, tween(ms, easing = Ease.Sheet))
                            }
                        }
                    },
                ),
        ) {
            Box(Modifier.fillMaxWidth().height(20.dp), contentAlignment = Alignment.Center) { Grip() }
            content()
        }
    }
}

/** The finger distance that a rubber-banded offset of [shown] px came from (inverse of the √ band). */
private fun rubberInverse(shown: Float, density: Float): Float {
    val dp = shown / density
    return (dp / 3f) * (dp / 3f) * density
}

/** Waits for the pointer to lift; true if it lifted without being consumed or cancelled. */
private suspend fun androidx.compose.ui.input.pointer.AwaitPointerEventScope.waitForUpOrCancel(): Boolean {
    while (true) {
        val ev = awaitPointerEvent()
        if (ev.changes.any { it.isConsumed }) return false
        if (ev.changes.all { !it.pressed }) return true
    }
}

/** The floating sheets' shadow (float-up by default) drawn under a rounded rect of [radius]. */
fun Modifier.drawShadowBehind(c: EnsydoColors, radius: Dp, up: Boolean = true): Modifier = this.drawBehind {
    drawShadowLayers(c.shadowFloat, Offset.Zero, size, radius.toPx(), up = up)
}
