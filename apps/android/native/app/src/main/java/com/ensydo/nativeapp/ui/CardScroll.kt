package com.ensydo.nativeapp.ui

import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.delay
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imeAnimationTarget
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.offset
import androidx.compose.ui.zIndex
import kotlinx.coroutines.flow.collectLatest

// How a long task scrolls in its card (docs/design.md, "Open task on phones"): its title sticks at
// the top, cut to its first line, and what scrolls runs on under the bottom row and fades out there.

/** The web's FOOT_FADE (TaskDetail.svelte): over the chips' line gone 8 into it, fading over the 40 above… */
private val CHIPS_INTO = 8.dp
private val CHIPS_FADE = 40.dp

/** …else at the band's top over 30, a quarter of the text left there, so it reads as going on. */
private val BAND_FADE = 30.dp
private const val BAND_FLOOR = 0.25f

/** What scrolls under the stuck title fades in over this much below it (stick-title.ts FADE). */
private val TITLE_FADE = 32.dp

/** The end of the stuck title's line fades out over this much while there's more of it (END, 2.5 em). */
private val TITLE_END = 41.dp

/** Where its text starts in its row, after the checkbox. */
private val TITLE_START = 30.dp

/** What shows of the title's box ([height]), [scrolled] that far: what scrolls covers it from its bottom up, down to [first] (its first line's bottom). */
internal fun titleShown(height: Float, first: Float, scrolled: Float): Float =
    (height - scrolled.coerceAtLeast(0f)).coerceIn(first.coerceIn(0f, height), height)

/**
 * How far to scroll so that [offset]..[offset]+[size] (in a view [view] high) is clear of the [top]
 * and [foot] px at its ends: the least that does it, 0 when it is or can't be. What's in view already
 * never asks for more than there is to scroll ([back] up, [left] down): the rest would move the card.
 */
internal fun scrollInto(offset: Float, size: Float, view: Float, top: Float, foot: Float, back: Float, left: Float): Float {
    val end = offset + size
    val over = offset - top
    val under = end - (view - foot).coerceAtLeast(top)
    return when {
        over >= 0f && under <= 0f -> 0f
        over < 0f && under > 0f -> 0f
        // (+ 0: never -0)
        over < 0f -> over.coerceAtLeast(minOf(-back, offset, 0f)) + 0f
        else -> under.coerceAtMost(maxOf(left, end - view, 0f))
    }
}

/** The card's scroller: where it is, and what of the title it shows stuck at its top. */
@Stable
internal class CardScroll(val state: ScrollState, density: Density) {
    private val foot = with(density) { (CHIPS_INTO + CHIPS_FADE).toPx() }

    /** The title's box (px). */
    var height by mutableFloatStateOf(0f)

    /** Its first line's bottom in it; null for a title of one line, which is never cut. */
    var firstLine by mutableStateOf<Float?>(null)

    /** What shows of it at least. */
    val first: Float get() = firstLine?.coerceAtMost(height) ?: height

    /** Its first line reads from right to left: it ends on the left. */
    var rtl by mutableStateOf(false)

    /** The title is written in: it shows whole, stuck where it is. */
    var writing by mutableStateOf(false)

    /**
     * It sticks only when all of it fits over the bottom row: a taller one (a long title in large
     * type, the keyboard up) scrolls as the rest does, or its end could never be read or written in.
     */
    val sticks: Boolean get() = height <= state.viewportSize - foot

    /** How far it's scrolled under the stuck title. */
    val under: Float get() = if (sticks) state.value.toFloat() else 0f

    /** What shows of the title: whole again by the time it rides back into its row ([ride]). */
    fun shown(ride: Float): Float {
        if (writing) return height
        val cut = titleShown(height, first, under)
        return lerpF(height, cut, ((ride - 0.45f) / 0.55f).coerceIn(0f, 1f))
    }

    /** What's left to scroll (px). */
    val left: Int get() = if (state.maxValue == Int.MAX_VALUE) 0 else state.maxValue - state.value
}

/** Brings what's written in or jumped to between the stuck title and the fade over the bottom row, not under them. */
@OptIn(ExperimentalFoundationApi::class)
internal class CardIntoView(private val scroll: CardScroll, private val density: Density, private val chips: Boolean) : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float {
        val back = scroll.state.value.toFloat()
        val left = scroll.left.toFloat()
        // Written in, the title is where it is: scrolling wouldn't move it.
        if (scroll.writing && scroll.sticks && offset >= -1f && offset + size <= scroll.height + 1f) return 0f
        val title = if (!scroll.sticks) 0f else if (scroll.writing) scroll.height else scroll.first
        val top = if (scroll.sticks) title + with(density) { TITLE_FADE.toPx() } else 0f
        val foot = with(density) { if (chips) (CHIPS_INTO + CHIPS_FADE).toPx() else BAND_FADE.toPx() }
        // Little room (the keyboard up on a small screen): only not behind the title or the chips' line.
        val reach = with(density) { if (chips) CARD_REACH.toPx() else 0f }
        if (containerSize - top - foot < size) return scrollInto(offset, size, containerSize, title, reach, back, left)
        return scrollInto(offset, size, containerSize, top, foot, back, left)
    }
}

/**
 * Keeps the caret of the field it's on in sight as it's written in: Compose's own field scrolls to
 * it only when it gets the focus, so a paragraph growing past what shows took the caret with it.
 * [shown] is the field's transformation, [layout] its last layout. Last in the field's modifiers, so
 * that the caret's place is the text's. (Only a caret that moves asks: a scroll away from it stays;
 * and it's read beside the composition, so a key composes nothing for it.)
 */
@Composable
internal fun Modifier.caretInSight(value: TextFieldValue, shown: VisualTransformation, held: () -> Boolean = { false }, layout: () -> TextLayoutResult?): Modifier {
    val sight = remember { BringIntoViewRequester() }
    var focused by remember { mutableStateOf(false) }
    val now by rememberUpdatedState(value)
    val transformation by rememberUpdatedState(shown)
    val laidOut by rememberUpdatedState(layout)
    val here by rememberUpdatedState(held)
    fun caret(selecting: Boolean = false): Rect? {
        val at = now
        val text = laidOut()
        if (!(focused || here()) || !(selecting || at.selection.collapsed) || text == null) return null
        val offset = transformation.filter(at.annotatedString).offsetMapping.originalToTransformed(at.selection.end)
        return text.getCursorRect(offset.coerceIn(0, text.layoutInput.text.length))
    }
    LaunchedEffect(sight) {
        snapshotFlow { caret() }.collectLatest { caret -> if (caret != null) sight.bringIntoView(caret) }
    }
    AfterWindowChange { if (focused) sight.bringIntoView(caret(selecting = true)) }
    return onFocusChanged { focused = it.isFocused }.bringIntoViewRequester(sight)
}

/**
 * Runs [then] when the window has turned, folded or split, once the keyboard has come to rest in it
 * (it goes and comes back with a turn): what was written in is somewhere else by then.
 */
@Composable
internal fun AfterWindowChange(then: suspend () -> Unit) {
    val window = LocalWindowInfo.current.containerSize
    val seen = remember { arrayOf(window) }
    val keyboard = WindowInsets.ime
    val density = LocalDensity.current
    val now by rememberUpdatedState(then)
    LaunchedEffect(window) {
        if (seen[0] == window) return@LaunchedEffect
        seen[0] = window
        withTimeoutOrNull(2_000) {
            snapshotFlow { keyboard.getBottom(density) }.collectLatest {
                delay(150)
                now()
            }
        }
    }
}

/** The scroller goes on this far under the chips' line, without taking the room. */
internal val CARD_REACH = CHIPS_INTO

/** A card lower than this can't hold its title, a line of notes, its chips and its bottom row: what's fixed of it, and its lines at the usual text size. */
private val LOW_CARD = 140.dp
private val LOW_CARD_TEXT = 120.dp

/** Whether the window (on its side, with the keyboard that's there or coming) leaves a card less than that; [held]: as it was until now. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun lowCard(held: Boolean): Boolean {
    val window = LocalWindowInfo.current.containerSize.height.toFloat()
    val density = LocalDensity.current
    val status = WindowInsets.statusBars
    val keyboard = WindowInsets.imeAnimationTarget
    val low by remember(window, density, status, keyboard) {
        derivedStateOf {
            with(density) {
                val room = cardBottomLimit(window, keyboard.getBottom(density).toFloat(), this.density) - status.getTop(density) - 6.dp.toPx()
                minOf(0.6f * window, room) < LOW_CARD.toPx() + LOW_CARD_TEXT.toPx() * fontScale.coerceAtLeast(1f)
            }
        }
    }
    val was = remember { booleanArrayOf(low) }
    if (!held) was[0] = low
    return was[0]
}

internal fun Modifier.reachUnder(chips: Boolean): Modifier = if (!chips) this else layout { measurable, cons ->
    val reach = CARD_REACH.roundToPx()
    val p = measurable.measure(cons.offset(vertical = reach))
    layout(p.width, (p.height - reach).coerceAtLeast(0)) { p.place(0, 0) }
}

/** What scrolls fades out at the scroller's end while there's more of it (nothing at its end, or when it all fits). */
internal fun Modifier.footFade(scroll: CardScroll, chips: Boolean): Modifier = graphicsLayer {
    compositingStrategy = if (scroll.left > 0) CompositingStrategy.Offscreen else CompositingStrategy.Auto
}.drawWithContent {
    drawContent()
    val left = scroll.left
    if (left > 0) {
        val len = (if (chips) CHIPS_FADE + CHIPS_INTO else BAND_FADE).toPx()
        val floor = lerpF(1f, if (chips) 0f else BAND_FLOOR, (left / len).coerceIn(0f, 1f))
        val fade = Brush.verticalGradient(
            listOf(Color.Black, Color.Black.copy(alpha = floor)),
            startY = size.height - len,
            endY = size.height,
        )
        drawRect(fade, blendMode = BlendMode.DstIn)
    }
}

/**
 * The title, stuck at the top of what scrolls: moved with the scroll and cut, never laid out again.
 * Behind it the card's own [fill] ([alpha]: gone with the body as the card closes), out to the
 * card's edges ([start], [end] past the title's box), which what scrolls fades in below.
 */
internal fun Modifier.stuckTitle(
    scroll: CardScroll,
    fill: Color,
    start: Dp,
    end: Dp,
    ride: () -> Float,
    alpha: () -> Float,
    write: () -> Unit,
): Modifier = this
    .zIndex(1f)
    .overLayer { translationY = scroll.under }
    .drawWithContent {
        val s = scroll.under
        if (s <= 0f) return@drawWithContent drawContent()
        val shown = scroll.shown(ride())
        val back = fill.copy(alpha = alpha())
        val clear = back.copy(alpha = 0f)
        val left = Offset(-start.toPx(), 0f)
        val wide = size.width + (start + end).toPx()
        drawRect(back, left, Size(wide, shown))
        val fade = TITLE_FADE.toPx()
        val under = back.copy(alpha = back.alpha * (s / fade).coerceAtMost(1f))
        drawRect(
            Brush.verticalGradient(listOf(under, clear), startY = shown, endY = shown + fade),
            left.copy(y = shown),
            Size(wide, fade),
        )
        drawContent()
        // More of the title than shows: its line's end fades out, as much as a line of it is gone.
        val gone = ((size.height - shown) / scroll.first.coerceAtLeast(1f)).coerceIn(0f, 1f)
        if (gone > 0f) {
            val len = TITLE_END.toPx() * gone
            // (Right to left, its end is after the checkbox.)
            val from = if (scroll.rtl) TITLE_START.toPx() else size.width - len
            drawRect(
                Brush.horizontalGradient(if (scroll.rtl) listOf(back, clear) else listOf(clear, back), startX = from, endX = from + len),
                Offset(from, 0f),
                Size(len, shown),
            )
        }
    }
    // Cut to what shows, for taps too: below it they're for what scrolls.
    .graphicsLayer {
        val shown = scroll.shown(ride())
        clip = shown < size.height
        if (clip) shape = TopCut(shown)
    }
    .onSizeChanged { scroll.height = it.height.toFloat() }
    // Its empty spots take their taps too, not what's hidden behind them: stuck, they write in it.
    .pointerInput(scroll) { detectTapGestures { if (scroll.under > 0f) write() } }

/** Its top [height] px, as wide as it draws. */
private data class TopCut(val height: Float) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline =
        Outline.Rectangle(Rect(-size.width, 0f, size.width * 2f, height))
}
