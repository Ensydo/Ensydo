package com.ensydo.nativeapp.ui

import android.util.Log
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.exclude
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.ui.platform.LocalView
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
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.paneTitle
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
    /** With a [look]: it has ridden down and is gone (what opened it can forget it now). */
    onGone: () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    if (look == null) {
        if (visible) SheetWindow(onDismiss, dismissible, secure, null, rememberModalBottomSheetState(skipPartiallyExpanded = !half, confirmValueChange = { dismissible || it != SheetValue.Hidden }), content = content)
        return
    }
    var gone by remember { mutableStateOf(!visible) }
    if (!visible && gone) return
    val open by rememberUpdatedState(visible)
    val leaves by rememberUpdatedState(onGone)
    val peek = rememberBackPeek(LocalDev.current.backSheets())
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = !half, confirmValueChange = { dismissible || !open || it != SheetValue.Hidden })
    LaunchedEffect(visible) {
        if (visible) {
            gone = false
            if (peek.gone > 0f) peek.reset()
            if (state.currentValue != state.targetValue) state.show()
            return@LaunchedEffect
        }
        // The back gesture has taken it away already.
        if (peek.gone >= 1f) {
            gone = true
            leaves()
            return@LaunchedEffect
        }
        try {
            state.hide()
        } catch (e: CancellationException) {
            // A finger on it stopped the ride: gone at once. Opened again meanwhile: this effect ends.
            ensureActive()
        }
        gone = true
        leaves()
    }
    SheetWindow({ if (open) onDismiss() }, dismissible, secure, look, state, peek, keepUp = { open }) {
        CompositionLocalProvider(LocalSheetRides provides { state.isAnimationRunning }) {
            // On its way down a tap does nothing more, nor a key or TalkBack.
            Column(
                Modifier.then(if (visible) Modifier else Modifier.clearAndSetSemantics { }).onPreviewKeyEvent { !open }.pointerInput(Unit) {
                    awaitPointerEventScope { while (true) awaitPointerEvent(PointerEventPass.Initial).let { e -> if (!open) e.changes.forEach { it.consume() } } }
                },
                content = content,
            )
        }
    }
}

/** The look of the sheet around: its title and buttons follow it. Null: not in a sheet, or one that hasn't moved to the new look. */
internal val LocalSheetLook = staticCompositionLocalOf<SheetLook?> { null }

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

/** The sheet about [value]: up while there is one, and it still shows the last one on its way down. */
@Composable
fun <T : Any> HeldSheet(value: T?, onDismiss: () -> Unit, half: Boolean = false, content: @Composable ColumnScope.(T) -> Unit) {
    val held = rememberHeld(value != null, value)
    EnsydoSheet(visible = value != null, onDismiss = onDismiss, look = SheetLook.Tiles, half = half) { if (held != null) content(held) }
}

/** How many frames a sheet closed by hand has to be taken away in, before it counts as left hidden. */
private const val DISMISS_FRAMES = 6

/** How many sheets are up: each is a window over the app's own, which hides what that shows (the Undo toast). */
internal val sheetsUp = mutableIntStateOf(0)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
private fun SheetWindow(onDismiss: () -> Unit, dismissible: Boolean, secure: Boolean, look: SheetLook?, state: SheetState, peek: BackPeek = rememberBackPeek(LocalDev.current.backSheets()), keepUp: () -> Boolean = { true }, content: @Composable ColumnScope.() -> Unit) {
    DisposableEffect(Unit) {
        sheetsUp.intValue++
        onDispose { sheetsUp.intValue-- }
    }
    val asked = remember { sheetsAsked.intValue }
    if (dismissible) LaunchedEffect(sheetsAsked.intValue) { if (sheetsAsked.intValue != asked) onDismiss() }
    // One that comes to rest hidden while it's still up would stay an invisible window over the app, or
    // hang above its foot without a scrim: its rise cut short by a keyboard or a sheet going under it
    // (EHKDBskl), or a new height in the very frame the rise ends, which Material takes for hidden
    // (upLgZstE). It rises again.
    val up by rememberUpdatedState(keepUp)
    LaunchedEffect(state) {
        fun leftHidden() = state.hasExpandedState && state.currentValue == SheetValue.Hidden && !state.isAnimationRunning
        // (Before it has risen once, its own opening is on the way.)
        var risen = false
        snapshotFlow { leftHidden() to (state.currentValue != SheetValue.Hidden || state.isAnimationRunning) }
            .collect { (hidden, moving) ->
                if (moving) risen = true
                if (!hidden || !(risen || dismissible)) return@collect
                // Closed by hand: whoever opened it has just been told and takes it away, and this ends with it.
                if (dismissible) repeat(DISMISS_FRAMES) { withFrameNanos { } }
                while (leftHidden() && up()) {
                    Log.w("EnsydoSheet", "came to rest hidden while it stays: up again")
                    try {
                        state.show()
                    } catch (e: CancellationException) {
                        // A finger holds it down there: once that lets go.
                        ensureActive()
                        withFrameNanos { }
                    }
                }
            }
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
    val tried = peek.style != null
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        modifier = if (tried) Modifier.pulledSheet(peek, state, c.sheetScrim) else Modifier,
        sheetState = state,
        properties = if (dismissible) {
            ModalBottomSheetProperties(securePolicy = if (secure) SecureFlagPolicy.SecureOn else SecureFlagPolicy.Inherit)
        } else {
            // (Nor does the page behind it: a screen reader would stop there at a "Close sheet" that does nothing.)
            ModalBottomSheetProperties(securePolicy = SecureFlagPolicy.SecureOn, shouldDismissOnBackPress = false, shouldDismissOnClickOutside = false)
        },
        shape = RoundedCornerShape(topStart = r, topEnd = r),
        containerColor = if (glass == null) c.popover else Color.Transparent,
        contentColor = c.foreground,
        tonalElevation = 0.dp,
        // (Under a style of the back gesture it lightens as the sheet goes: drawn by [pulledSheet], this one only takes the taps.)
        scrimColor = if (tried) Color.Transparent else c.sheetScrim,
        // The platform's handle is a button that opens or closes the sheet: named, and only where it does.
        dragHandle = if (dismissible) ({ handle(Modifier.semantics { contentDescription = handles }) }) else null,
    ) {
        // The sheet is a window of its own: the root's testTagsAsResourceId doesn't reach it, and
        // the smoke finds the sheet's fields by their tags.
        Column(Modifier.clearOfSides().imePadding().semantics { testTagsAsResourceId = true }) {
            if (tried) SheetBack(peek, state, dismissible, onDismiss)
            if (!dismissible) handle(Modifier)
            CompositionLocalProvider(LocalColors provides remember(c, glass) { c.on(glass) }, LocalSheetLook provides look) { content() }
        }
    }
}

/** A sheet's surface without its window, for previews and pictures: [content] as on a sheet in the one look. */
@Composable
internal fun SheetSurface(content: @Composable ColumnScope.() -> Unit) {
    val c = LocalColors.current.greySheet
    val r = sheetRadius(SheetLook.Tiles)
    Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp)) {
        CompositionLocalProvider(LocalColors provides c, LocalSheetLook provides SheetLook.Tiles) { content() }
    }
}

/**
 * Clear of what the system's buttons and the camera cover of a sheet at the window's sides: it's in the
 * middle, so on a phone on its side mostly nothing. What's in the sheet has no sides left to keep clear of.
 */
@Composable
@OptIn(ExperimentalMaterial3Api::class)
private fun Modifier.clearOfSides(): Modifier {
    val covered = WindowInsets.navigationBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Horizontal)
    val beside = ((LocalWindowInfo.current.containerSize.width - with(LocalDensity.current) { BottomSheetDefaults.SheetMaxWidth.roundToPx() }) / 2).coerceAtLeast(0)
    val own = remember(covered, beside) { covered.exclude(WindowInsets(left = beside, right = beside)) }
    return windowInsetsPadding(own).consumeWindowInsets(covered)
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

/** Back closes the sheet as the style being tried has it; what's in the sheet comes first, and so does Material's way from all the way up to half open. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SheetBack(peek: BackPeek, state: SheetState, dismissible: Boolean, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    val toHalf = state.currentValue == SheetValue.Expanded && state.hasPartiallyExpandedState
    // Let go of already: a second back on its way out asks for nothing more.
    val left = remember { booleanArrayOf(false) }
    PeekBack(peek, enabled = dismissible && !toHalf) {
        if (left[0]) return@PeekBack
        if (peek.value == 0f) {
            // Nothing followed (reduced motion, no gesture): down, as without a style.
            scope.launch { state.hide() }.invokeOnCompletion { if (!state.isVisible) onDismiss() }
            return@PeekBack
        }
        left[0] = true
        peek.leave(EnsydoTokens.duration.move) {
            onDismiss()
            // Whoever opened it kept it (it's busy): it comes back.
            scope.launch {
                repeat(3) { withFrameNanos { } }
                peek.comeBack()
                left[0] = false
            }
        }
    }
}

/**
 * The sheet under the back gesture: drawn as [peek] has it, over a scrim that goes with it. It takes the whole
 * window's height, so nothing is cut off where the sheet stands (Material moves it down inside its own bounds).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Modifier.pulledSheet(peek: BackPeek, state: SheetState, scrim: Color): Modifier {
    val shown by animateFloatAsState(if (state.targetValue != SheetValue.Hidden) 1f else 0f, LocalMotion.current.tween(EnsydoTokens.duration.menuIn, easing = Ease.Out), label = "sheet-scrim")
    // Its middle and its foot, for the ones that shrink: the sheet's own, not the window's.
    val tall = remember { mutableIntStateOf(0) }
    return this
        .drawBehind { drawRect(scrim, alpha = shown * peek.veil) }
        .graphicsLayer {
            if (peek.value == 0f) return@graphicsLayer
            val p = peek.pose
            translationX = peek.way * p.x * size.width
            translationY = p.y * tall.intValue
            scaleX = p.scale
            scaleY = p.scale
            transformOrigin = TransformOrigin(0.5f, 1f)
            alpha = p.alpha.coerceIn(0f, 1f)
        }
        .layout { m, k ->
            val p = m.measure(k.copy(minWidth = 0, minHeight = 0))
            tall.intValue = p.height
            layout(k.maxWidth, k.maxHeight) { p.place((k.maxWidth - p.width) / 2, 0) }
        }
}

/** A form in a sheet: it scrolls when it's taller than the room above the keyboard. Each [step] of it starts at its top, and TalkBack says its [title] as it comes. */
@Composable
internal fun ColumnScope.SheetForm(step: Any? = null, title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val scroll = key(step) { rememberScrollState() }
    Column(Modifier.weight(1f, fill = false).fillMaxWidth().semantics { if (title != null) paneTitle = title }.verticalScroll(scroll), content = content)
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
