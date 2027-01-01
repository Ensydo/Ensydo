package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitLongPressOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.LocalPinnableContainer
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.ensydo.nativeapp.screens.list.DROP_ANSWER_MS
import com.ensydo.nativeapp.screens.list.DragScroll
import com.ensydo.nativeapp.screens.list.LaidOut
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LIFT_SCALE
import com.ensydo.nativeapp.ui.LocalWritten
import com.ensydo.nativeapp.ui.onlyDrawn
import com.ensydo.nativeapp.ui.stayingHeight
import com.ensydo.nativeapp.ui.rememberHaptics
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

/*
 * A routine dragged onto a category on the Routines page (`HabitsPage.svelte`'s drag, grouped by
 * category): held for the long-press timeout, its row, line or card lifts and a copy follows the
 * finger; let go over another category's heading or routines, or over where it goes without one,
 * it's filed there (the core's `file`, which puts it last there). Where it can go is the core's
 * (each routine's `drops`); held and let go without moving, nothing is written. A hold on a
 * card's check stays its Add sheet; a sideways swipe on the table's days still moves them.
 */

/** The Routines page's drag: what's held, where the finger is, and the group it would go to. */
@Stable
internal class RoutineDrag(
    /** Files routine `id` in a category (null: out of its own). */
    private val onFile: (id: String, category: String?) -> Unit,
) {
    /** The routine held; none: nothing. */
    var held by mutableStateOf<Routine?>(null)
        private set

    /** The routine let go and filed: it stays where it was let go until the core's groups have it there ([shownIn]). */
    var dropped by mutableStateOf<Routine?>(null)
        private set

    /** The group [dropped] was filed in. */
    private var filedIn: String? = null

    /** The key of the group it would go to: one of its `drops`, under the finger. */
    var over by mutableStateOf<String?>(null)
        private set

    /** Where it was held in the root, and where in it the finger is. */
    private var start = Offset.Zero
    internal var grab = Offset.Zero
        private set
    internal var width = 0
        private set

    /** The finger in the root. */
    internal var finger by mutableStateOf(Offset.Zero)
        private set

    /** It moved since it was lifted: let go, it drops. */
    private var moved = false

    /** The page's list in the root (its top), set as it's placed. */
    var listTop by mutableFloatStateOf(0f)

    /** What [dropped] lies on: an item of the page, and the finger's y less that item's top. */
    private var on: Pair<Any, Float>? = null

    /** The overlay's top left in the root, set as it's placed. */
    var overlay = Offset.Zero

    /** What the copy draws: the held routine as it's shown. */
    internal var copy by mutableStateOf<(@Composable () -> Unit)?>(null)
        private set

    /** The page as laid out: its groups (for a category's id), and where its items are. */
    internal var groups: List<RoutineGroup> = emptyList()
    internal var items: () -> List<LaidOut> = { emptyList() }

    /** How far above its first category's heading text "No category" takes a drop, px (it shows there while the group is empty). */
    internal var noneRoom = 0

    /** The first category's key while "No category" shows above it; null: it doesn't. */
    internal val noneAbove: String?
        get() {
            val r = held ?: return null
            if (NONE !in r.drops || groups.any { it.key == NONE && it.routines.isNotEmpty() }) return null
            return groups.firstOrNull { it.head is GroupHead.Category }?.key
        }

    internal fun lift(r: Routine, at: Offset, grab: Offset, width: Int, copy: @Composable () -> Unit) {
        start = at + grab
        finger = start
        this.grab = grab
        this.width = width
        this.copy = copy
        moved = false
        over = null
        dropped = null
        held = r
    }

    /** The finger moved to [to] (in the root), or the page under it: aims again. */
    internal fun move(to: Offset, slop: Float) {
        finger = to
        if ((to - start).getDistance() > slop) moved = true
        aim()
    }

    /** Aims at the group under the finger. */
    internal fun aim() {
        val r = held ?: return
        val to = groupAt(items(), (finger.y - listTop).roundToInt(), noneAbove, noneRoom)
        over = to?.takeIf { it in r.drops }
    }

    /** Let go: files it where it's over, once it moved; it stays there until [settle]. */
    internal fun drop() {
        val r = held
        val to = over
        if (r == null || to == null || !moved) return cancel()
        onFile(r.id, (groups.firstOrNull { it.key == to }?.head as? GroupHead.Category)?.id)
        val y = (finger.y - listTop).roundToInt()
        on = items().firstOrNull { y >= it.top && y < it.bottom }?.let { it.key to finger.y - it.top }
        filedIn = to
        dropped = r
        held = null
        over = null
    }

    /** The finger, or, [dropped], where it let go, on the page as it scrolls since. Null: that place scrolled away. */
    internal fun copyAt(): Offset? {
        if (dropped == null) return finger
        val (key, by) = on ?: return finger
        return items().firstOrNull { it.key == key }?.let { Offset(finger.x, it.top + by) }
    }

    /** [dropped]'s place scrolled away: its copy isn't there then, or it would take the touches of what it covers. */
    internal val outOfSight: Boolean by derivedStateOf { dropped != null && copyAt() == null }

    /** The core's new groups [now] are here: done once they have it there (ones from an earlier change don't yet, AGvzrtMO). */
    internal fun shownIn(now: List<RoutineGroup>) {
        val id = dropped?.id ?: return
        if (now.any { g -> g.key == filedIn && g.routines.any { it.id == id } }) settle()
    }

    /** Its new groups are here, or the filing is written and brought none (refused). */
    internal fun settle() {
        if (dropped != null) cancel()
    }

    internal fun cancel() {
        dropped = null
        held = null
        over = null
        copy = null
    }

    companion object {
        /** The routines without a category (the core's `NO_CATEGORY`). */
        const val NONE = ""
    }
}

/**
 * The group under [y] (in the list's offset space) among the laid-out [items]: a group's heading
 * (`group:<key>`) or its routines (`<key>/<id>`); over the top [room] px of [noneAbove]'s heading,
 * the routines without a category. Null: no group (the header, the archived ones).
 */
internal fun groupAt(items: List<LaidOut>, y: Int, noneAbove: String?, room: Int): String? {
    val item = items.firstOrNull { y >= it.top && y < it.bottom } ?: return null
    val key = item.key as? String ?: return null
    if (key.startsWith("group:")) {
        val group = key.removePrefix("group:")
        return if (group == noneAbove && y < item.top + room) RoutineDrag.NONE else group
    }
    // A row, a line or a row of cards: `<group>/<id>` (a category's id has no slash).
    return key.substringBefore('/', missingDelimiterValue = "").takeIf { key.contains('/') }
}

/**
 * The drag of routine [r] on [drag]'s page, on the row, line or card it's put on: a hold lifts it
 * and draws [copy] under the finger. [skip]: where a press isn't a hold to drag (a card's check,
 * whose hold is its Add sheet), in this one's coordinates. Nothing where it can't be dragged.
 */
@Composable
internal fun Modifier.lifts(drag: RoutineDrag?, r: Routine, skip: ((Offset) -> Boolean)? = null, copy: @Composable () -> Unit): Modifier {
    if (drag == null || r.drops.isEmpty()) return this
    val haptics = rememberHaptics()
    val now by rememberUpdatedState(r)
    val copyNow by rememberUpdatedState(copy)
    val skipNow by rememberUpdatedState(skip)
    val pinnable by rememberUpdatedState(LocalPinnableContainer.current)
    // Kept across recompositions: placing it again may not come with one.
    val self = remember { arrayOfNulls<LayoutCoordinates>(1) }
    return this
        .onPlaced { self[0] = it }
        .graphicsLayer { alpha = if ((drag.held ?: drag.dropped)?.id == r.id) HELD_ALPHA else 1f }
        .pointerInput(drag) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                if (skipNow?.invoke(down.position) == true) return@awaitEachGesture
                val long = awaitLongPressOrCancellation(down.id) ?: return@awaitEachGesture
                val me = self[0]?.takeIf { it.isAttached } ?: return@awaitEachGesture
                // Kept while it's dragged: the page may scroll it away under the finger.
                val pin = pinnable?.pin()
                try {
                    drag.lift(now, me.localToRoot(Offset.Zero), long.position, me.size.width) { copyNow() }
                    haptics.press()
                    long.consume()
                    while (true) {
                        // Before the row's own tap (Initial, parent first): a hold let go where it
                        // lifted, with no move, isn't a tap that opens the routine.
                        val e = awaitPointerEvent(PointerEventPass.Initial)
                        val ch = e.changes.firstOrNull { it.id == down.id } ?: break
                        // (An up already consumed is a cancelled touch, the screen locked say: nothing filed.)
                        val cancelled = !ch.pressed && ch.isConsumed
                        ch.consume()
                        if (!ch.pressed) {
                            if (!cancelled) drag.drop()
                            break
                        }
                        val was = drag.over
                        drag.move(me.localToRoot(ch.position), viewConfiguration.touchSlop)
                        if (drag.over != was && drag.over != null) haptics.tick()
                    }
                } finally {
                    if (drag.held?.id == now.id) drag.cancel()
                    pin?.release()
                }
            }
        }
}

/**
 * The page's side of [drag]: it knows the [groups] and where the items of [listState] are, scrolls
 * near the top and bottom while a routine is held, and draws the copy under the finger, a little
 * larger, over the page. Put in the page's box, last.
 */
@Composable
internal fun RoutineDragLayer(drag: RoutineDrag, groups: List<RoutineGroup>, listState: LazyListState) {
    drag.groups = groups
    // In the same frame as its new place, so it isn't drawn twice.
    remember(groups) {
        drag.shownIn(groups)
        groups
    }
    val written by rememberUpdatedState(LocalWritten.current)
    LaunchedEffect(drag.dropped) {
        if (drag.dropped == null) return@LaunchedEffect
        written()
        delay(DROP_ANSWER_MS)
        drag.settle()
    }
    drag.items = { listState.layoutInfo.let { info -> info.visibleItemsInfo.map { LaidOut(it.key, it.offset - info.viewportStartOffset, it.offset - info.viewportStartOffset + it.size) } } }
    drag.noneRoom = with(LocalDensity.current) { HEADING_ROOM.roundToPx() }
    val inset = with(LocalDensity.current) { stayingHeight().roundToPx() }
    DragScroll(listState, inset, { drag.listTop }, { drag.finger.y.takeIf { drag.held != null } }, drag::aim)
    val copy = drag.copy?.takeUnless { drag.outOfSight } ?: return
    val width = with(LocalDensity.current) { drag.width.toDp() }
    Box(
        Modifier
            .zIndex(2f)
            .offset { ((drag.copyAt() ?: Offset.Zero) - drag.grab - drag.overlay).let { IntOffset(it.x.roundToInt(), it.y.roundToInt()) } }
            .width(width)
            .graphicsLayer { scaleX = LIFT_SCALE; scaleY = LIFT_SCALE; alpha = if (drag.copyAt() == null) 0f else 1f }
            .shadow(8.dp, RoundedCornerShape(EnsydoTokens.radius.row))
            .background(com.ensydo.nativeapp.ui.LocalColors.current.background, RoundedCornerShape(EnsydoTokens.radius.row))
            .onlyDrawn("routine-lifted"),
    ) { copy() }
}

/** TalkBack's way to file a routine, which can't drag: Move to category… opens the file sheet. */
internal fun moveToCategory(label: String, r: Routine, onFile: ((String) -> Unit)?): List<CustomAccessibilityAction> =
    if (onFile == null || r.drops.isEmpty()) emptyList() else listOf(CustomAccessibilityAction(label) { onFile(r.id); true })

/** How faint the held routine stands in its place. */
private const val HELD_ALPHA = 0.3f

/** The room above a category heading's name ([GroupHeading]'s top): "No category" shows there while it takes a drop. */
internal val HEADING_ROOM: Dp = 32.dp
