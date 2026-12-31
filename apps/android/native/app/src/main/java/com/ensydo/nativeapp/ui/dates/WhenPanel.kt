package com.ensydo.nativeapp.ui.dates

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animate
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.dismiss
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.CardRoom
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Grip
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.lerpF
import com.ensydo.nativeapp.ui.rememberHeld
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Between it and the keyboard, and between it and the card. */
private const val GAP = 8f

/** At the window's sides, as the card's. */
private const val SIDE = 6f

/** As wide as a sheet gets. */
private const val WIDEST = 640f

/** What it and a card you can still read take of the window at the normal text size, and what a keyboard that isn't up yet will. */
private const val NEEDS = 440f
private const val KEYBOARD = 260f

/**
 * The When picker's small part over a new task's card: in the app's own window, not a sheet, because a
 * sheet is a window that takes the focus, and the keyboard would close and come back. The card moves up
 * for it ([cardLimit]).
 */
@Stable
class WhenPanel {
    var open by mutableStateOf(false)
        private set

    /** How far it's up: 0 behind the keyboard, 1 in its place; a little more as it's pulled on up. */
    var up by mutableFloatStateOf(0f)
    internal var height by mutableIntStateOf(0)

    /** It's taller than what the window has over the keyboard (turned, split, a taller keyboard). */
    internal var tight by mutableStateOf(false)

    /** The new task's title, which gets the focus back when the panel's own field had it. */
    val title = FocusRequester()
    internal var typing = false

    /** What the window has between its top and the keyboard, and that keyboard, in px (the card's layout says it). */
    internal var room = 0f
    internal var keyboard = 0f

    /** Whether it fits over the keyboard with the card above it; else the sheet opens. */
    fun fits(density: Float, fontScale: Float): Boolean = room - (if (keyboard > 0f) 0f else KEYBOARD * density) >= NEEDS * density * max(1f, fontScale)

    fun show() {
        tight = false
        open = true
    }

    /** It goes; the keyboard stays, with what's typed next going into the title. */
    fun close() {
        if (!open) return
        if (typing) title.requestFocus()
        open = false
    }

    /** Where a card's bottom edge may be at most: [free] without the panel. */
    internal fun cardLimit(free: Float, h: Float, covered: Float, px: Float): Float =
        if (up == 0f) free else min(free, lerpF(free, h - covered - (2 * GAP) * px - height, up.coerceAtMost(1f)))
}

/** [panel] as it's drawn, over the card: [onMore] opens the rest, in the sheet, [onTight] the small sheet, when it doesn't fit any more; each gets the words still in its field. [room]: the column the card is in. */
// @feature:tasks.due-date
@Composable
fun WhenPanelLayer(panel: WhenPanel, room: CardRoom?, model: WhenModel?, onEdit: (WhenEdit) -> Unit, read: suspend (String) -> WhenReading?, onMore: (String) -> Unit, onTight: (String) -> Unit) {
    val motion = LocalMotion.current
    val shown = panel.open && model != null
    LaunchedEffect(shown) {
        // (Its height is known once it's drawn.)
        if (shown) withFrameNanos { }
        animate(panel.up, if (shown) 1f else 0f, animationSpec = motion.tween(EnsydoTokens.duration.open, easing = Ease.Sheet)) { v, _ -> panel.up = v }
    }
    val m = rememberHeld(shown, model)
    if (m == null || (!shown && panel.up == 0f)) return
    BackHandler(enabled = panel.open) { panel.close() }
    val typed = rememberTypedDate()
    // Opened again before it was down: what was typed the last time was dropped.
    LaunchedEffect(panel.open) { if (panel.open) typed.text = "" }
    val edit by rememberUpdatedState(onEdit)
    // A tap beside it only closes it, and goes on with the task: a date typed by then is meant. (Once the
    // finger is up: one from the edge may be the back gesture, which the system takes away and which drops it.)
    if (panel.open) {
        Box(
            Modifier.fillMaxSize().testTag("when-panel-beside").pointerInput(panel) {
                awaitEachGesture {
                    awaitFirstDown().consume()
                    val up = waitForUpOrCancellation() ?: return@awaitEachGesture
                    up.consume()
                    typed.leave { edit(it) }
                    panel.close()
                }
            },
        )
    }
    val focus = LocalFocusManager.current
    val toSheet = { open: (String) -> Unit ->
        // The keyboard goes once, here: given back its focus the title would bring it up again under the sheet.
        focus.clearFocus()
        panel.typing = false
        panel.close()
        open(typed.text)
    }
    val more = {
        typed.take(onEdit)
        toSheet(onMore)
    }
    if (panel.open && panel.tight) LaunchedEffect(Unit) { toSheet(onTight) }
    val ime = WindowInsets.ime
    val status = WindowInsets.statusBars
    val nav = WindowInsets.navigationBars
    val px = LocalDensity.current.density
    var travel by remember { mutableFloatStateOf(1f) }
    // How far the finger has it from its place (+ down).
    val pulled = remember { floatArrayOf(0f) }
    val drag = rememberDraggableState { dy ->
        pulled[0] += dy
        val by = pulled[0]
        panel.up = if (by >= 0f) (1f - by / travel).coerceAtLeast(0f) else 1f + min(-by / 4f, 16f * px) / travel
    }
    val title = stringResource(R.string.`when`)
    val c = LocalColors.current.greySheet
    val shape = RoundedCornerShape(EnsydoTokens.radius.popover)
    CompositionLocalProvider(LocalColors provides c) {
        Column(
            Modifier
                .layout { measurable, k ->
                    val left = room?.left ?: 0f
                    val across = (room?.right ?: k.maxWidth.toFloat()) - left
                    val w = min(across - 2 * SIDE * px, WIDEST * px).roundToInt().coerceAtLeast(1)
                    val keys = ime.getBottom(this)
                    val foot = max(keys, nav.getBottom(this)) + GAP * px
                    val p = measurable.measure(Constraints(minWidth = w, maxWidth = w))
                    panel.height = p.height
                    panel.tight = p.height + foot + status.getTop(this) > k.maxHeight
                    // Out of sight it's behind the keyboard, or below the window.
                    travel = p.height + if (keys > 0) GAP * px else foot
                    layout(k.maxWidth, k.maxHeight) {
                        p.placeWithLayer((left + (across - w) / 2f).roundToInt(), (k.maxHeight - foot - p.height).roundToInt()) { translationY = (1f - panel.up) * travel }
                    }
                }
                .onFocusChanged { panel.typing = it.hasFocus }
                .semantics {
                    isTraversalGroup = true
                    paneTitle = title
                    dismiss { panel.close(); true }
                }
                .testTag("when-panel")
                // On its way down a tap does nothing more.
                .pointerInput(panel) {
                    awaitPointerEventScope { while (true) awaitPointerEvent(PointerEventPass.Initial).let { e -> if (!panel.open) e.changes.forEach { it.consume() } } }
                }
                .clip(shape)
                .background(c.popover, shape)
                // (A tap between its parts isn't one beside it.)
                .pointerInput(Unit) { awaitEachGesture { awaitFirstDown().consume() } }
                .draggable(
                    drag,
                    Orientation.Vertical,
                    enabled = panel.open,
                    onDragStarted = { pulled[0] = 0f },
                    onDragStopped = { velocity ->
                        val v = velocity / 1000f
                        val flick = 0.4f * px
                        when {
                            v < -flick || (v <= flick && pulled[0] < -40f * px) -> more()
                            v > flick || pulled[0] > 0.3f * travel -> panel.close()
                            else -> animate(panel.up, 1f, animationSpec = motion.tween(EnsydoTokens.duration.open, easing = Ease.Sheet)) { x, _ -> panel.up = x }
                        }
                    },
                ),
        ) {
            Box(Modifier.fillMaxWidth().height(EnsydoTokens.size.sheetHandle), contentAlignment = Alignment.Center) { Grip() }
            SheetHead(title, onBack = null, tag = "when-page")
            TypedAndQuick(m, onEdit, read, panel::close, typed)
            SmallRest(m, onEdit, onMore = more, onClose = panel::close)
        }
    }
}
