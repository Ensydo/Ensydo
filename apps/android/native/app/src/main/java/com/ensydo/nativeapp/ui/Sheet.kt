package com.ensydo.nativeapp.ui

import android.util.Log
import android.view.MotionEvent
import android.view.Window
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.exclude
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.LocalIndication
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
import androidx.compose.runtime.MutableState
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
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.dates.pulls
import com.ensydo.nativeapp.ui.tokens.Radii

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
 * predictive back) dressed with Ensydo's tokens: the grey ground its white groups lie on, its corners
 * and scrim, the grip. The content keeps clear of the keyboard. Done with ([visible] false) it rides
 * down, and until it's gone [content] is drawn still, so it keeps what it showed ([rememberHeld]).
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
     * A tall one rests half open first (the web's `detents`), from where it goes all the way up or
     * closes; Back from all the way up goes to half, as Android's sheets do. A sheet no taller than
     * half the screen opens whole.
     */
    half: Boolean = false,
    /** It has ridden down and is gone (what opened it can forget it now). */
    onGone: () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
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
    SheetWindow({ if (open) onDismiss() }, dismissible, secure, state, peek, keepUp = { open }) {
        CompositionLocalProvider(LocalSheetRides provides { state.isAnimationRunning }, LocalSheetStays provides { open }) {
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

/** Where what's in a sheet puts what a drag on the sheet's handle moves first (a page that grows); null outside of one. */
internal val LocalSheetPull = staticCompositionLocalOf<MutableState<NestedScrollConnection?>?> { null }

/** What a tap beside the sheet does before it closes, set by what's in it (words typed but not set yet); null outside of one. */
internal val LocalSheetBeside = staticCompositionLocalOf<MutableState<(() -> Unit)?>?> { null }

/** Whether the sheet around is still open: a field left only because the sheet goes (back, a swipe down) isn't one the user has finished with. */
internal val LocalSheetStays = staticCompositionLocalOf<() -> Boolean> { { true } }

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
    EnsydoSheet(visible = value != null, onDismiss = onDismiss, half = half) { if (held != null) content(held) }
}

/** How many frames a sheet closed by hand has to be taken away in, before it counts as left hidden. */
private const val DISMISS_FRAMES = 6

/** How many sheets are up: each is a window over the app's own, which hides what that shows (the Undo toast). */
internal val sheetsUp = mutableIntStateOf(0)

private val HandleRing = MiddleRing(64.dp)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
private fun SheetWindow(onDismiss: () -> Unit, dismissible: Boolean, secure: Boolean, state: SheetState, peek: BackPeek, keepUp: () -> Boolean, content: @Composable ColumnScope.() -> Unit) {
    DisposableEffect(Unit) {
        sheetsUp.intValue++
        onDispose { sheetsUp.intValue-- }
    }
    OwnWindow()
    val beside = remember { mutableStateOf<(() -> Unit)?>(null) }
    val tap = remember { BesideTap() }
    // Material tells only that it's going, not by what: a tap beside it isn't a swipe or back.
    val dismiss by rememberUpdatedState(onDismiss)
    val onDismiss = remember {
        {
            if (tap.last) beside.value?.invoke()
            tap.last = false
            dismiss()
        }
    }
    // Caught on its way down and pulled up again: what closes it next is another touch, or back.
    LaunchedEffect(state) { snapshotFlow { state.targetValue == SheetValue.Hidden }.collect { going -> if (!going) tap.last = false } }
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
    val c = LocalColors.current.greySheet
    val r = Radii.radius4xl
    // What a tap on the handle does: from half open it opens the sheet all the way.
    val handles = stringResource(if (state.currentValue == SheetValue.PartiallyExpanded) R.string.details_expand_sheet else R.string.settings_close)
    val pull = remember { mutableStateOf<NestedScrollConnection?>(null) }
    val handle: @Composable (Modifier) -> Unit = { m ->
        Box(m.then(pull.value?.let { Modifier.pulls(it) } ?: Modifier).fillMaxWidth().height(EnsydoTokens.size.sheetHandle), contentAlignment = Alignment.Center) { Grip() }
    }
    val tried = peek.style != null
    // Material's button round the handle is as wide as the sheet, and its ripple filled all of that:
    // a finger leaves no mark on it, a keyboard has its ring round the grip.
    val marks = LocalIndication.current
    CompositionLocalProvider(LocalIndication provides HandleRing) {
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
            containerColor = c.popover,
            contentColor = c.foreground,
            tonalElevation = 0.dp,
            // (Under a style of the back gesture it lightens as the sheet goes: drawn by [pulledSheet], this one only takes the taps.)
            scrimColor = if (tried) Color.Transparent else c.sheetScrim,
            // The platform's handle is a button that opens or closes the sheet: named, and only where it does.
            dragHandle = if (dismissible) ({ handle(Modifier.semantics { contentDescription = handles }) }) else null,
        ) {
            // The sheet is a window of its own: the root's testTagsAsResourceId doesn't reach it, and
            // the smoke finds the sheet's fields by their tags.
            // (On its way out already, by a swipe, back or a first tap: a later touch changes nothing about that.)
            TellsBeside(tap) { state.targetValue == SheetValue.Hidden || peek.gone > 0f }
            val above = with(LocalDensity.current) { EnsydoTokens.size.sheetHandle.toPx() }
            Column(Modifier.onGloballyPositioned { tap.sheet = it.boundsInWindow().let { b -> b.copy(top = b.top - above) } }.clearOfSides().imePadding().semantics { testTagsAsResourceId = true }) {
                if (tried) SheetBack(peek, state, dismissible, onDismiss)
                if (!dismissible) handle(Modifier)
                CompositionLocalProvider(LocalIndication provides marks, LocalColors provides c, LocalSheetPull provides pull, LocalSheetBeside provides beside) { content() }
            }
        }    }

}

/** Whether the [last] touch of a sheet's window began beside the [sheet]: Material closes on it, drawn along or not. */
private class BesideTap {
    var sheet = Rect.Zero
    var last = false

    fun saw(e: MotionEvent, leaving: Boolean) {
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> if (!leaving) last = !sheet.contains(Offset(e.x, e.y))
            // (The system took it: its back gesture.)
            MotionEvent.ACTION_CANCEL -> last = false
        }
    }
}

/** Shows [tap] the touches of the sheet's window on their way in, and whether it was [leaving] by then. The scrim is Material's own and has no place to listen at. */
@Composable
private fun TellsBeside(tap: BesideTap, leaving: () -> Boolean) {
    val view = LocalView.current
    val leaves by rememberUpdatedState(leaving)
    DisposableEffect(view) {
        val window = generateSequence(view.parent) { it.parent }.filterIsInstance<DialogWindowProvider>().firstOrNull()?.window
        val before = window?.callback
        if (before != null) {
            window.callback = object : Window.Callback by before {
                override fun dispatchTouchEvent(event: MotionEvent): Boolean {
                    tap.saw(event, leaves())
                    return before.dispatchTouchEvent(event)
                }
            }
        }
        onDispose { if (before != null) window.callback = before }
    }
}

/** A sheet's surface without its window, for previews and pictures: [content] as on a sheet in the one look. */
@Composable
internal fun SheetSurface(content: @Composable ColumnScope.() -> Unit) {
    val c = LocalColors.current.greySheet
    val r = Radii.radius4xl
    Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp)) {
        CompositionLocalProvider(LocalColors provides c) { content() }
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
