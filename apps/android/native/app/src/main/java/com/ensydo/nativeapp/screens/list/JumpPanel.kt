package com.ensydo.nativeapp.screens.list

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.changedToUp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import com.ensydo.nativeapp.ui.Haptics
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.OwnWindow
import com.ensydo.nativeapp.ui.PickRegistry
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.edgeScroll
import com.ensydo.nativeapp.ui.pickable
import com.ensydo.nativeapp.ui.tokens.MotionDurations
import com.ensydo.nativeapp.ui.tokens.MotionEasings
import kotlinx.coroutines.flow.first

/** A row of the jump panel: a section or a board's column, its [name] and [count]. */
@Immutable
data class JumpEntry(val tag: String, val name: String, val count: Int)

/** One of the jump panel's two ends: the top and the bottom, a board's first and last column. Greyed while [enabled] says there's nowhere to go. */
class JumpEnd(val icon: List<String>, val label: String, val tag: String, val enabled: () -> Boolean, val go: () -> Unit)

/**
 * A jump button and its panel: whether it's [open], and the finger that went down on the button and
 * slides over the panel without letting go (`Browse`'s and the bar's slide-to-pick). The panel is a
 * window of its own, but Android keeps sending the finger to the button's: [slide] turns the
 * button's place for it into the panel's.
 */
@Stable
class JumpHold {
    var open by mutableStateOf(false)
        internal set
    internal val picks = PickRegistry()
    internal var panel: LayoutCoordinates? = null

    /** What letting go on the row or end tagged so does; false: nothing there to pick. */
    internal var pick: (String) -> Boolean = { false }

    /** Whether the end or row tagged so can be picked now. */
    internal var takes: (String) -> Boolean = { false }

    fun show() {
        picks.lit = null
        open = true
    }

    fun close() {
        picks.rest()
        open = false
    }

    internal fun toggle() = if (open) close() else show()

    /** The finger is at [at] on the screen: what's under it lights up, with a tick as that changes. */
    internal fun slide(at: Offset, haptics: Haptics) {
        val box = panel?.takeIf { it.isAttached }
        val p = box?.findRootCoordinates()?.screenToLocal(at)
        val bounds = box?.boundsInRoot()
        // Beside the panel nothing lights, and its names don't scroll.
        if (p == null || bounds == null || p.x < bounds.left || p.x > bounds.right) {
            picks.rest()
            picks.lit = null
            return
        }
        picks.slide(p) { q ->
            val key = picks.at(q)?.takeIf(takes)
            if (key != picks.lit) {
                picks.lit = key
                if (key != null) haptics.tick()
            }
        }
    }

    /** Let go: on something lit that's picked, anywhere else the panel closes. */
    internal fun letGo() {
        val key = picks.lit
        picks.rest()
        if (key == null || !pick(key)) close()
    }
}

/**
 * The finger on the jump button: down opens the panel at once, let go in place leaves it open for a
 * tap; slid off, it picks in the panel ([JumpHold.slide]). [here] is the button's own place.
 */
internal suspend fun PointerInputScope.holdToJump(hold: JumpHold, haptics: Haptics, here: () -> LayoutCoordinates?) = awaitEachGesture {
    val down = awaitFirstDown()
    down.consume()
    val wasOpen = hold.open
    if (!wasOpen) {
        haptics.press()
        hold.show()
    }
    var slid = false
    while (true) {
        val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id }
        // Taken away (a system gesture): a slide ends without a pick.
        if (change == null || change.isConsumed) {
            if (slid) hold.close()
            return@awaitEachGesture
        }
        if (change.changedToUp()) {
            change.consume()
            if (slid) hold.letGo() else if (wasOpen) hold.close()
            return@awaitEachGesture
        }
        if (!slid && (change.position - down.position).getDistance() > SLOP.toPx()) slid = true
        if (slid) here()?.takeIf { it.isAttached }?.let { hold.slide(it.localToScreen(change.position), haptics) }
        change.consume()
    }
}

/**
 * What the jump button opens, on a list as on a board: always on the button's left (right to left: its right), its bottom level
 * with the button's, as wide on every page. So its two ends are at the same spot wherever it opens,
 * however many [entries] stand above them: those that don't fit scroll, from the one you're in ([here]).
 * [button] is where the button is in the window; [entries] and [here] are asked as it opens.
 */
// @feature:views.jump-menu
@Composable
internal fun JumpPanel(
    hold: JumpHold,
    button: () -> Rect,
    entries: @Composable () -> List<JumpEntry>,
    here: () -> Int?,
    onPick: (Int) -> Unit,
    first: JumpEnd,
    last: JumpEnd,
) {
    val seen = remember { MutableTransitionState(false) }
    seen.targetState = hold.open
    if (!seen.currentState && !seen.targetState) return
    OwnWindow()
    val density = LocalDensity.current
    val motion = LocalMotion.current
    val place = remember(density) { with(density) { BesideButton(GAP.roundToPx(), INSET.roundToPx(), SHADOW.roundToPx()) } }
    // What the button leaves beside it on a narrow phone, and under the status bar on a low one.
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val at = button()
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val room = if (rtl) LocalWindowInfo.current.containerSize.width - at.right else at.left
    val width = with(density) { min(WIDTH, room.toDp() - GAP - EDGE) }
    val height = with(density) { min(TALLEST, at.bottom.toDp() - INSET - status - EDGE) }
    Popup(place, hold::close, PopupProperties(focusable = true)) {
        AnimatedVisibility(
            seen,
            enter = fadeIn(motion.tween(MotionDurations.pop, easing = MotionEasings.easeOut)) +
                scaleIn(motion.tween(MotionDurations.pop, easing = MotionEasings.easeOut), initialScale = 0.96f, transformOrigin = TransformOrigin(if (rtl) 0f else 1f, 1f)),
            exit = fadeOut(motion.tween(MotionDurations.popOut, easing = MotionEasings.easeOut)),
        ) {
            // Room for its shadow: the popup's window ends there. A tap on it is one beside the panel.
            Box(Modifier.pointerInput(hold) { detectTapGestures { hold.close() } }.padding(SHADOW)) {
                // As a sheet of items: grey, what's on it a step lighter.
                CompositionLocalProvider(LocalColors provides LocalColors.current.greySheet) {
                    Surface(
                        Modifier.width(width).onGloballyPositioned { hold.panel = it }.pointerInput(Unit) { detectTapGestures { } }.testTag("jump-menu"),
                        shape = RoundedCornerShape(ROUND + PAD),
                        color = LocalColors.current.popover,
                        shadowElevation = MenuDefaults.ShadowElevation,
                    ) {
                        Column(Modifier.heightIn(max = height).padding(PAD), Arrangement.spacedBy(PAD)) {
                            val rows = entries()
                            // (The one it opened at, by its key: it stays marked while a tap scrolls away and the panel fades.)
                            val current = remember { here()?.let { rows.getOrNull(it)?.tag } }
                            SideEffect {
                                val ends = listOf(first, last)
                                hold.takes = { tag -> ends.firstOrNull { it.tag == tag }?.enabled?.invoke() ?: true }
                                hold.pick = pick@{ tag ->
                                    val end = ends.firstOrNull { it.tag == tag }
                                    val row = rows.indexOfFirst { it.tag == tag }
                                    if (end != null) end.go() else if (row >= 0) onPick(row) else return@pick false
                                    true
                                }
                            }
                            if (rows.isNotEmpty()) JumpSelector(rows, current, hold.picks, onPick, Modifier.weight(1f, fill = false))
                            JumpEnds(first, last, hold.picks)
                        }
                    }
                }
            }
        }
    }
}

/**
 * Which section to go to: the names with their counts, [here] (a tag) marked, opened with it in the
 * middle; a finger that slides over them ([picks]) marks the one under it instead. Only what's in
 * here is the choice's look; the panel around it (its place, its two ends) knows nothing of it.
 */
@Composable
private fun JumpSelector(rows: List<JumpEntry>, here: String?, picks: PickRegistry, onPick: (Int) -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val start = rows.indexOfFirst { it.tag == here }.coerceAtLeast(0)
    val shape = RoundedCornerShape(ROUND)
    val state = rememberLazyListState(start)
    // As soon as it's laid out (the panel has yet to fade in): the one you're in to the middle, as far as the ends let it.
    LaunchedEffect(state) {
        val info = snapshotFlow { state.layoutInfo }.first { i -> i.visibleItemsInfo.any { it.index == start } }
        val row = info.visibleItemsInfo.first { it.index == start }
        state.scroll { scrollBy(row.offset - (info.viewportSize.height - row.size) / 2f) }
    }
    LazyColumn(modifier.fillMaxWidth().edgeScroll(picks, state).clip(shape).testTag("jump-sections"), state) {
        itemsIndexed(rows, key = { _, r -> r.tag }) { i, r ->
            val on by remember(r.tag, here) { derivedStateOf { (picks.lit ?: here) == r.tag } }
            PressBox(
                { onPick(i) },
                Modifier.fillMaxWidth().pickable(picks, r.tag).testTag(r.tag).semantics { selected = r.tag == here },
                shape = shape,
                fill = if (on) c.state else c.popover,
                pressed = if (on) c.state else c.accent,
            ) {
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 18.dp, vertical = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Txt(r.name, if (on) Type.rowSemibold else Type.row, if (on) c.stateForeground else c.foreground, Modifier.weight(1f), maxLines = atLarge(2))
                    Txt(r.count.toString(), Type.count, if (on) c.stateForeground.copy(alpha = 0.75f) else c.mutedForeground)
                }
            }
        }
    }
}

/** The panel's two ends, side by side across it: two filled buttons, always both there. */
@Composable
internal fun JumpEnds(first: JumpEnd, last: JumpEnd, picks: PickRegistry? = null, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(PAD)) {
        End(first, picks)
        End(last, picks)
    }
}

@Composable
private fun RowScope.End(end: JumpEnd, picks: PickRegistry?) {
    val c = LocalColors.current
    val enabled = end.enabled()
    val lit = picks?.lit == end.tag
    PressBox(
        end.go,
        Modifier
            .weight(1f)
            .height(48.dp)
            .then(if (picks != null) Modifier.pickable(picks, end.tag) else Modifier)
            .testTag(end.tag)
            .semantics { contentDescription = end.label },
        shape = RoundedCornerShape(ROUND),
        // (In the dark a sheet's items are too close to it for a button.)
        fill = if (lit) c.state else if (c.dark) c.input else c.item,
        pressed = c.accent,
        enabled = enabled,
        // Filled when greyed too: two buttons, not one and a gap.
    ) { Ico(end.icon, if (lit) c.stateForeground else if (enabled) c.foreground else c.foreground.copy(alpha = 0.38f), 20.dp) }
}

/** On the button's left (right to left: its right), [gap] from it, the panel's bottom [inset] above the button's (its circle's); [shadow] is the room around the panel. */
internal class BesideButton(private val gap: Int, private val inset: Int, private val shadow: Int) : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize) =
        IntOffset(
            if (layoutDirection == LayoutDirection.Rtl) anchorBounds.right + gap - shadow else anchorBounds.left - gap - popupContentSize.width + shadow,
            anchorBounds.bottom - inset - popupContentSize.height + shadow,
        )
}

/** As wide on every page: the ends' place goes by it. */
private val WIDTH = 252.dp
private val TALLEST = 480.dp
private val GAP = 6.dp

/** The panel's padding, the gap between its parts, and its rows' and ends' corners; its own are round about the same middle. */
private val PAD = 8.dp
private val ROUND = 24.dp

/** The button's circle (40) in its tap area (44). */
internal val INSET = 2.dp
private val EDGE = 12.dp
private val SHADOW = 12.dp

/** How far a finger on the button goes before it slides (the web's 8 px). */
private val SLOP = 8.dp
