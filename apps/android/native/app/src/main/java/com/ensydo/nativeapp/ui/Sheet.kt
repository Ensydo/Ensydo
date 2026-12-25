package com.ensydo.nativeapp.ui

import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalBottomSheetProperties
import androidx.compose.material3.SheetState
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.mutableIntStateOf
import kotlin.math.abs
import kotlin.math.roundToInt
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.offset
import androidx.compose.ui.window.SecureFlagPolicy

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.max
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.min
import kotlin.math.sqrt
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import com.ensydo.nativeapp.R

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
 * The app's one bottom sheet: the platform's ModalBottomSheet (drag, scrim, system insets,
 * predictive back) dressed with Ensydo's tokens: the popover colour, the sheet's corners and
 * scrim, the grip. The content keeps clear of the keyboard.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun EnsydoSheet(
    visible: Boolean,
    onDismiss: () -> Unit,
    /**
     * False for a sheet only its own button closes (a recovery key shown once): no swipe, back or
     * scrim tap hides it, and the window is kept out of screenshots and the recents.
     */
    dismissible: Boolean = true,
    /** True while it shows a secret (a recovery key being typed, a device link): kept out of screenshots and the recents. */
    secure: Boolean = false,
    /**
     * The look being tried ([sheetLook]): its corners, and it rides down when it's done with; until
     * it's gone, [content] is drawn still, so it keeps what it showed ([rememberHeld]). Null: gone at once.
     */
    look: SheetLook? = null,
    /**
     * A tall one rests half open first (the web's `detents`), from where it goes all the way up or
     * closes; Back from all the way up goes to half, as Android's sheets do. A sheet no taller than
     * half the screen opens whole.
     */
    half: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    if (look == null) {
        if (visible) SheetWindow(onDismiss, dismissible, secure, null, rememberModalBottomSheetState(skipPartiallyExpanded = !half, confirmValueChange = { dismissible || it != SheetValue.Hidden }), content)
        return
    }
    var gone by remember { mutableStateOf(!visible) }
    if (!visible && gone) return
    val open by rememberUpdatedState(visible)
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = !half, confirmValueChange = { dismissible || !open || it != SheetValue.Hidden })
    LaunchedEffect(visible) {
        if (visible) {
            gone = false
            if (state.currentValue != state.targetValue) state.show()
            return@LaunchedEffect
        }
        try {
            state.hide()
        } catch (e: CancellationException) {
            // A finger on it stopped the ride: gone at once. Opened again meanwhile: this effect ends.
            ensureActive()
        }
        gone = true
    }
    SheetWindow({ if (open) onDismiss() }, dismissible, secure, look, state) {
        CompositionLocalProvider(LocalSheetRides provides { state.isAnimationRunning }) {
            // On its way down a tap does nothing more.
            Column(
                Modifier.pointerInput(Unit) {
                    awaitPointerEventScope { while (true) awaitPointerEvent(PointerEventPass.Initial).let { e -> if (!open) e.changes.forEach { it.consume() } } }
                },
                content = content,
            )
        }
    }
}

/** Whether the sheet around is riding up or down now: then its place can't follow a height that changes frame by frame. */
internal val LocalSheetRides = staticCompositionLocalOf { { false } }

/** Up by what of it lies below the window's end: what stands at a sheet's bottom stays in sight while that rests half open. */
internal fun Modifier.inSight(): Modifier = layout { measurable, constraints ->
    val p = measurable.measure(constraints)
    layout(p.width, p.height) {
        // Read here, so it follows the sheet without a recomposition.
        val below = coordinates?.let { it.positionInRoot().y + p.height - it.findRootCoordinates().size.height } ?: 0f
        p.place(0, -below.coerceAtLeast(0f).roundToInt())
    }
}

/** [value] while [live], and after that the last one it had then: what a sheet on its way down still shows. */
@Composable
internal fun <T> rememberHeld(live: Boolean, value: T): T {
    val held = remember { arrayOfNulls<Any?>(1).also { it[0] = value } }
    if (live) held[0] = value
    @Suppress("UNCHECKED_CAST")
    return held[0] as T
}

/** How many sheets are up: each is a window over the app's own, which hides what that shows (the Undo toast). */
internal val sheetsUp = mutableIntStateOf(0)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
private fun SheetWindow(onDismiss: () -> Unit, dismissible: Boolean, secure: Boolean, look: SheetLook?, state: SheetState, content: @Composable ColumnScope.() -> Unit) {
    DisposableEffect(Unit) {
        sheetsUp.intValue++
        onDispose { sheetsUp.intValue-- }
    }
    // (A sheet opened from a grey page isn't grey itself.)
    val c = LocalColors.current.let { if (look?.joined == true) it.greySheet else it.plain }
    val r = sheetRadius(look)
    val glass = sheetGlass(c)
    val under = LocalColors.current.background
    val shot = rememberShot(LocalAppBehind.current.takeIf { glass != null && glass.blur > 0.dp }, under)
    // What a tap on the handle does: from half open it opens the sheet all the way.
    val handles = stringResource(if (state.currentValue == SheetValue.PartiallyExpanded) R.string.details_expand_sheet else R.string.settings_close)
    val handle: @Composable (Modifier) -> Unit = { m ->
        // (Glass is drawn from here, the first in the sheet, for all of it. The pane is made here: this is the sheet's own window.)
        // Solid until there's something to blur: the page itself would show sharp.
        val clear = if (glass == null || (glass.blur > 0.dp && shot == null)) 0f else glass.clear
        val window = LocalView.current
        val surface = if (glass == null) Modifier else Modifier.glassSheet(rememberPane(shot, glass.blur, under, over = c.sheetScrim), c.popover, clear, down = { window.height })
        Box(surface.then(m).fillMaxWidth().height(EnsydoTokens.size.sheetHandle), contentAlignment = Alignment.Center) { Grip() }
    }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = state,
        properties = if (dismissible) {
            ModalBottomSheetProperties(securePolicy = if (secure) SecureFlagPolicy.SecureOn else SecureFlagPolicy.Inherit)
        } else {
            ModalBottomSheetProperties(securePolicy = SecureFlagPolicy.SecureOn, shouldDismissOnBackPress = false)
        },
        shape = RoundedCornerShape(topStart = r, topEnd = r),
        containerColor = if (glass == null) c.popover else Color.Transparent,
        contentColor = c.foreground,
        tonalElevation = 0.dp,
        scrimColor = c.sheetScrim,
        // The platform's handle is a button that opens or closes the sheet: named, and only where it does.
        dragHandle = if (dismissible) ({ handle(Modifier.semantics { contentDescription = handles }) }) else null,
    ) {
        // The sheet is a window of its own: the root's testTagsAsResourceId doesn't reach it, and
        // the smoke finds the sheet's fields by their tags.
        Column(Modifier.imePadding().semantics { testTagsAsResourceId = true }) {
            if (!dismissible) handle(Modifier)
            CompositionLocalProvider(LocalColors provides remember(c, glass) { c.on(glass) }) { content() }
        }
    }
}

/** How a glass sheet looks on [c]; null: sheets are solid. */
@Composable
internal fun sheetGlass(c: EnsydoColors): GlassLook? {
    val set = glassLook().takeIf { devOn(DevSwitches.GlassSheets) } ?: return null
    return remember(set, c) { set.copy(clear = clearOn(c.popover, c.foreground, set.clear, set.blur, c.sheetScrim)) }
}

/** These colours on a [glass] sheet; null: a solid one. */
internal fun EnsydoColors.on(glass: GlassLook?) = if (glass == null || glass.clear <= 0f) this else onGlass(worst(popover, foreground, glass.clear, glass.blur, sheetScrim))

/** A sheet's glass in [color] behind this, or as far [down] as that (px, read as it's drawn: before the window is laid out it's 0; the sheet clips it). */
internal fun Modifier.glassSheet(pane: Pane?, color: Color, clear: Float, down: () -> Int = { 0 }): Modifier = pane(pane).drawWithCache {
    val path = Path()
    onDrawBehind {
        val area = Rect(0f, 0f, size.width, maxOf(size.height, down().toFloat()))
        path.rewind()
        path.addRect(area)
        drawGlass(pane, path, area, color, clear)
    }
}

/** A form in a sheet: it scrolls when it's taller than the room above the keyboard. Each [step] of it starts at its top. */
@Composable
internal fun ColumnScope.SheetForm(step: Any? = null, content: @Composable ColumnScope.() -> Unit) {
    val scroll = key(step) { rememberScrollState() }
    Column(Modifier.weight(1f, fill = false).fillMaxWidth().verticalScroll(scroll), content = content)
}

/**
 * Room for the shadow of what's inside, taking none itself: a layer that fades is cut at its
 * edges, and with it the shadow. The content pads itself by [SHADOW_ROOM] again.
 */
fun Modifier.shadowRoom(): Modifier = layout { m, k ->
    val room = SHADOW_ROOM.roundToPx()
    val p = m.measure(k.offset(2 * room, 2 * room))
    layout(p.width - 2 * room, p.height - 2 * room) { p.place(-room, -room) }
}

/** How far a floating shadow reaches at most. */
val SHADOW_ROOM = 40.dp

/** The floating sheets' shadow (float-up by default) drawn under a rounded rect of [radius]. */
fun Modifier.drawShadowBehind(c: EnsydoColors, radius: Dp, up: Boolean = true): Modifier = this.drawBehind {
    drawShadowLayers(c.shadowFloat, Offset.Zero, size, radius.toPx(), up = up)
}
