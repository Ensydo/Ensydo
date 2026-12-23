package com.ensydo.nativeapp.ui

import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.X
import kotlinx.coroutines.flow.collectLatest

/**
 * The room a page's rows make where + dragged over them would add ([Chrome.plus]). Only drawing:
 * the page's rows are drawn in pieces, those below the gap lower, so no row is measured, placed or
 * recomposed for it, however long the list is, and every page's rows can do it.
 */
@Stable
internal class PlusRoom {
    private class Gap(val spot: PlusSpot, val from: Float, val to: Float)

    /** The gaps opening and closing; together they're one room wide while + goes from one to the next. */
    private var gaps by mutableStateOf(emptyList<Gap>())
    private val t = Animatable(1f)

    /** The list's top in the root (px). */
    private var top = 0f

    /** The list is at [bounds] (the root's px), its first [inset] px under the header. */
    fun placed(ui: Chrome, bounds: Rect, inset: Float) {
        top = bounds.top
        ui.plus.top = bounds.top + inset
        ui.plus.width = bounds.width
    }

    val open by derivedStateOf { gaps.isNotEmpty() }

    /** Opens the gap at [spot] (null: none) and closes the others. */
    suspend fun to(spot: PlusSpot?, spec: AnimationSpec<Float>) {
        val now = gaps.associate { it.spot to share(it) }
        gaps = (now.keys + listOfNotNull(spot)).map { Gap(it, now[it] ?: 0f, if (it == spot) 1f else 0f) }
        t.snapTo(0f)
        t.animateTo(1f, spec)
        gaps = gaps.filter { it.to > 0f }
    }

    private fun share(g: Gap) = lerp(g.from, g.to, t.value)

    /** Each gap's height in the list and how far it's open (0 to 1), from the top. */
    private fun cuts(ui: Chrome): List<Pair<Float, Float>> {
        val spots = plusSpots(ui.plusBounds, ui.plusHeads, ui.subBounds)
        return gaps.mapNotNull { g -> spots[g.spot]?.let { it - top to share(g) } }.sortedBy { it.first }
    }

    /** How far down the outline is (px in the list), and how clearly it shows. */
    fun outline(ui: Chrome, room: Float): Pair<Float, Float> {
        // (Read, so it goes with its gap when a scroll moves the rows under a finger held still.)
        ui.plus.moves
        var shift = 0f
        var y = 0f
        var shares = 0f
        for ((at, share) in cuts(ui)) {
            y += (at + shift) * share
            shift += share * room
            shares += share
        }
        return if (shares == 0f) 0f to 0f else y / shares to shares.coerceAtMost(1f)
    }

    /** The list drawn with its gaps. */
    fun parts(ui: Chrome, listState: LazyListState) = Modifier.drawWithContent {
        if (!open) {
            drawContent()
            return@drawWithContent
        }
        // (Read, so a scroll under + draws the gap where its row went.)
        listState.layoutInfo
        val list = this
        val room = PLUS_ROOM_DP.dp.toPx()
        var from = 0f
        var shift = 0f
        fun piece(to: Float) {
            if (to > from + shift) clipRect(0f, from + shift, size.width, to) { translate(0f, shift) { list.drawContent() } }
        }
        for ((at, share) in cuts(ui)) {
            piece(at + shift)
            from = at
            shift += share * room
        }
        piece(size.height)
    }
}

/** The page's [PlusRoom]: it follows + ([Chrome.plus]) and scrolls the list near its edges. */
@Composable
internal fun rememberPlusRoom(ui: Chrome, listState: LazyListState): PlusRoom {
    val room = remember(ui) { PlusRoom() }
    val spec = LocalMotion.current.tween<Float>(EnsydoTokens.duration.move, easing = Ease.Out)
    LaunchedEffect(room, spec) {
        snapshotFlow { ui.plus.drop?.spot }.collectLatest { if (it != null || room.open) room.to(it, spec) }
    }
    PlusScrolls(ui, listState)
    return room
}

/** Scrolls [state] while + is near its edges and [over] it. */
@Composable
internal fun PlusScrolls(ui: Chrome, state: ScrollableState, over: () -> Boolean = { true }) {
    val px = LocalDensity.current.density
    val isOver by rememberUpdatedState(over)
    // Frames are asked for only while the finger is near an edge.
    LaunchedEffect(ui, state, px) {
        val edge = derivedStateOf { ui.plusScroll() != 0f && isOver() }
        snapshotFlow { edge.value }.collectLatest { on ->
            var last = 0L
            while (on) {
                val now = withFrameNanos { it }
                // (By the time, not the frame: as fast at 120 Hz.)
                val seconds = if (last == 0L) 0f else ((now - last) / 1e9f).coerceAtMost(0.05f)
                last = now
                if (seconds == 0f) continue
                // (Where the last frame's scroll put the rows.)
                ui.plusAim()
                if (state.scrollBy(ui.plusScroll() * SCROLL_DP * px * seconds) == 0f) break
            }
        }
    }
}

/** The list's fastest scroll under +, dp a second. */
private const val SCROLL_DP = 960f

/** The spot or target letting go would take, clearly stronger than the quiet ones. */
private val EnsydoColors.plusLit get() = state.copy(alpha = if (dark) 0.28f else 0.16f)

/** The outline of the task or note + would add, in the room the rows made: two spots side by side, New task's and New note's, the one under the finger lit. */
// @feature:tasks.add-drag-plus
@Composable
internal fun PlusOutline(ui: Chrome, room: PlusRoom) {
    if (!room.open) return
    val c = LocalColors.current
    // (Closing, it stays as it was let go.)
    val note = remember { mutableStateOf(false) }
    val notes = remember { mutableStateOf(true) }
    val tasks = remember { mutableStateOf(true) }
    ui.plus.drop?.let {
        note.value = it.note
        notes.value = it.notes
        tasks.value = it.tasks
    }
    val roomPx = with(LocalDensity.current) { PLUS_ROOM_DP.dp.toPx() }
    Row(
        Modifier
            .fillMaxWidth()
            .height(PLUS_ROOM_DP.dp)
            .graphicsLayer {
                val (y, shown) = room.outline(ui, roomPx)
                translationY = y
                alpha = shown
            }
            .testTag("plus-drop")
            .padding(horizontal = 8.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        val kinds = listOfNotNull(false.takeIf { tasks.value || !notes.value }, true.takeIf { notes.value })
        for (isNote in kinds) {
            val lit = note.value == isNote
            val ink = if (lit) c.foreground else c.mutedForeground
            Row(
                Modifier
                    .weight(if (kinds.size == 1) 1f else if (isNote) 1f - TASK_SHARE else TASK_SHARE)
                    .fillMaxHeight()
                    .background(if (lit) c.plusLit else c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.row))
                    .padding(horizontal = 8.dp)
                    .semantics { selected = lit }
                    .testTag(if (isNote) "add-drop-note" else "add-drop-task"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.width(30.dp)) {
                    if (isNote) NoteMark(priority = 0) else TaskBox(filled = false, priority = 0)
                }
                Txt(stringResource(if (isNote) R.string.add_kind_note else R.string.new_task), Type.rowTitle, ink)
            }
        }
    }
}

/** While + is dragged, in the bar's place: Cancel where + was ([homeEnd], [homeBottom] from the corner, [size]), and the Inbox. */
// @feature:tasks.add-drag-plus
@Composable
internal fun BoxScope.PlusTargets(ui: Chrome, homeEnd: Dp, homeBottom: Dp, size: Dp, inboxBottom: Dp, inboxHeight: Dp) {
    val on by remember(ui) { derivedStateOf { ui.plus.at != null } }
    val shown by animateFloatAsState(if (on) 1f else 0f, LocalMotion.current.tween(EnsydoTokens.duration.move, easing = Ease.Out), label = "plusTargets")
    if (!on && shown == 0f) return
    val c = LocalColors.current
    val cancel = stringResource(R.string.add_drag_cancel)
    val over by remember(ui) { derivedStateOf { ui.plus.over } }
    val appears = Modifier.graphicsLayer {
        alpha = shown
        scaleX = lerp(0.85f, 1f, shown)
        scaleY = scaleX
    }
    Box(
        Modifier
            .align(Alignment.BottomEnd)
            .padding(end = homeEnd, bottom = homeBottom)
            .size(size)
            .then(appears)
            .clip(CircleShape)
            .background(c.popover)
            .background(if (over == PlusOver.Cancel) c.plusLit else c.fillQuiet)
            .semantics {
                contentDescription = cancel
                selected = over == PlusOver.Cancel
            }
            .testTag("add-drop-cancel"),
        contentAlignment = Alignment.Center,
    ) { Ico(LucidePaths.X, if (over == PlusOver.Cancel) c.foreground else c.mutedForeground, 24.dp) }
    if (ui.plusToInbox) {
        DisposableEffect(ui) { onDispose { ui.plus.inbox = null } }
        val lit = over == PlusOver.Inbox
        Row(
            Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = inboxBottom)
                .height(inboxHeight)
                .onGloballyPositioned { ui.plus.inbox = it.boundsInRoot() }
                .then(appears)
                .drawBehind { drawShadowLayers(c.shadowIsland, Offset.Zero, this.size, this.size.height / 2f) }
                .clip(CircleShape)
                .background(c.popover)
                .background(if (lit) c.plusLit else c.popover)
                .padding(horizontal = 22.dp)
                .semantics { selected = lit }
                .testTag("add-drop-inbox"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Ico(LucidePaths.Inbox, c.foreground, 22.dp)
            Spacer(Modifier.width(10.dp))
            Txt(stringResource(R.string.list_inbox), Type.rowTitle, c.foreground)
        }
    }
}
