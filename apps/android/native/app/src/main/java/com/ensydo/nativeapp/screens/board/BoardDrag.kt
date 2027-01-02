package com.ensydo.nativeapp.screens.board

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.screens.list.CHECKS_OFF
import com.ensydo.nativeapp.screens.list.DONE
import com.ensydo.nativeapp.screens.list.DropSlot
import com.ensydo.nativeapp.ui.ListDrop
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.abs

/** Where a lifted card would go: [slot] in column [key], its line at [lineY] (root px). */
data class BoardSlot(val key: String, val slot: DropSlot, val lineY: Float)

/** A place on a column: [by] from its cards' top left, or from the card [item] there. */
private class Anchor(val column: String, val item: Any?, val by: Offset)

/**
 * A card dragged across a board (the web's touch drag, `drag.svelte.ts`, between `BoardColumn`s):
 * held still for the long-press time, it lifts and follows the finger; over a section's column it
 * shows where it would go; let go there, the core's batch `drop` puts it ([onDrop]) and the
 * board that comes of it shows it there. Only UI state: the cards' places come from the columns' lazy lists.
 */
@Stable
class BoardDrag {
    /** The lifted card and the column it came from. */
    var card by mutableStateOf<BoardCard?>(null)
        private set
    var from by mutableStateOf<String?>(null)
        private set

    /** The card let go in a new place: it stays there until the core's board has it there ([shownIn]). */
    var dropped by mutableStateOf<BoardCard?>(null)
        private set

    /** Whether a board has [dropped] where it was let go. */
    private var placed: (List<BoardColumn>) -> Boolean = { true }

    /** What [dropped] lies on: the board snaps to a column and scrolls under it meanwhile. */
    private var on: Anchor? = null

    /** The finger, in root px, and the lifted card's offset from its top-left. */
    var finger by mutableStateOf(Offset.Zero)
    var grip by mutableStateOf(Offset.Zero)

    /**
     * Each column's cards' lazy list and its bounds (root px, unclipped), from the board. The
     * bounds are state: the board scrolling under a still finger moves the drop line with it.
     */
    val lists = HashMap<String, LazyListState>()
    val bounds = mutableStateMapOf<String, Rect>()

    /** A finger scrolls a column's cards, or not any more. */
    var onScrolls: (Boolean) -> Unit = {}

    /** The column's cards (as the core has them), by column key. */
    var columns: List<BoardColumn> = emptyList()

    /** How the board is sorted (as [dropSlots] reads it), and a card's inset in its column (px). */
    var sort = "manual"
    var pad = 0f

    fun lift(card: BoardCard, column: String, at: Offset, cardTopLeft: Offset) {
        dropped = null
        this.card = card
        from = column
        finger = at
        grip = at - cardTopLeft
    }

    /** The finger is off the board (on Quick edit, or Browse): nothing is dropped on it. */
    var away by mutableStateOf(false)

    /** Let go at [slot]: it stays there meanwhile, unless that's where it already is (no new board comes). */
    fun stay(slot: BoardSlot) {
        val lifted = card ?: return
        val cards = columns.firstOrNull { it.key == from }?.cards.orEmpty()
        val next = cards.getOrNull(cards.indexOfFirst { it.id == lifted.id } + 1)?.id
        if (slot.key == from && slot.slot.before == next) return
        val at = finger - grip
        val box = bounds[slot.key] ?: return
        val info = lists[slot.key]?.layoutInfo
        val y = finger.y - box.top + (info?.viewportStartOffset ?: 0)
        val item = info?.visibleItemsInfo?.minByOrNull { abs(it.offset + it.size / 2f - y) }
        on = Anchor(slot.key, item?.key, at - box.topLeft - Offset(0f, item?.offset?.toFloat() ?: 0f))
        placed = placing(lifted.id, from, slot)
        dropped = lifted
    }

    /**
     * What tells a board with card [id] let go at [slot] from one without it yet. Its old place
     * and other cards' changes say nothing: in another column, that it's there or left its own; in
     * its own, that it's on the other side of the card it was moved past.
     */
    private fun placing(id: String, from: String?, slot: BoardSlot): (List<BoardColumn>) -> Boolean {
        fun List<BoardColumn>.ids(key: String?) = firstOrNull { it.key == key }?.cards.orEmpty().map { it.id }
        if (slot.key != from) {
            // (On a board by tag it can be in both columns already.)
            val both = id in columns.ids(slot.key)
            return { now -> id !in now.ids(from) || (!both && id in now.ids(slot.key)) }
        }
        val ids = columns.ids(from)
        val before = slot.slot.before
        val to = if (before == null) ids.size else ids.indexOf(before)
        val up = to < ids.indexOf(id)
        val past = if (up) before else ids.take(to).lastOrNull { it != id }
        return { now ->
            val there = now.ids(from)
            val (its, other) = there.indexOf(id) to there.indexOf(past)
            its < 0 || (other >= 0 && (its < other) == up)
        }
    }

    /** The copy's top left (root px): under the finger, or, [dropped], where it lies on its column. Null: that place scrolled away. */
    fun copyAt(): Offset? {
        if (dropped == null) return finger - grip
        val a = on ?: return null
        val box = bounds[a.column] ?: return null
        if (a.item == null) return box.topLeft + a.by
        val item = lists[a.column]?.layoutInfo?.visibleItemsInfo?.firstOrNull { it.key == a.item } ?: return null
        return box.topLeft + a.by + Offset(0f, item.offset.toFloat())
    }

    /** [dropped]'s place scrolled away: its copy isn't there then, or it would take the touches of what it covers. */
    val outOfSight: Boolean by derivedStateOf { dropped != null && copyAt() == null }

    /** The core's new board [now] is here: done once it has the card where it was let go (one from an earlier change doesn't yet, muhl3Ke8). */
    fun shownIn(now: List<BoardColumn>) {
        if (dropped != null && placed(now)) settle()
    }

    /** The core's new board is here, or the drop is written and brought none (refused). */
    fun settle() {
        dropped = null
    }

    fun clear() {
        card = null
        from = null
        away = false
    }

    /** The Completed column's bounds (root px), while the board shows it. */
    var doneBounds by mutableStateOf<Rect?>(null)

    /** The lifted card is over the Completed column: let go there it's checked off. */
    val overDone: Boolean get() = slot()?.slot == CHECKS_OFF

    /** The column under the finger, its slot; null where nothing is dropped (a group's column, between columns). */
    fun slot(): BoardSlot? {
        val lifted = card ?: return null
        if (away) return null
        if (doneBounds?.contains(finger) == true && !lifted.row.task.done) return BoardSlot(DONE, CHECKS_OFF, 0f)
        val column = columns.firstOrNull { c -> bounds[c.key]?.let { finger.x in it.left..it.right } == true } ?: return null
        val top = bounds[column.key]?.top ?: return null
        // A smart view's board: the slot's part is the column's key; another column takes it only
        // when it takes drops, its field set by the core (the web's `#groupPlan`).
        val own = column.key == from
        val part = if (column.part == null) {
            column.group?.takeIf { own || column.drops } ?: return null
        } else {
            column.part
        }
        val list = lists[column.key] ?: return null
        // As a list's part (dropSlots): sorted by hand, any place; by date or priority, any place in
        // its own column (it takes a neighbour's); else into another column only, at its top (on a
        // smart view's board, where its sorting puts it).
        val every = sort == "manual" || (own && (sort == "due" || sort == "priority"))
        val info = list.layoutInfo
        val visible = info.visibleItemsInfo
        // The cards' top: under the day's events, which a card let go on them goes below too.
        val head = visible.firstOrNull { it.index < column.first }?.let { top + (it.offset + it.size - info.viewportStartOffset) } ?: top
        if (!every) return if (own) null else BoardSlot(column.key, DropSlot(part, null, 0, placed = column.part != null), head)
        // The finger in the list's item space; the first card under it: past every laid-out card
        // whose middle is above it (the lifted one not counted), the cards before those all above.
        val y = finger.y - top + info.viewportStartOffset
        var next = visible.lastOrNull()?.let { it.index + 1 - column.first } ?: 0
        var line = head
        for (item in visible) {
            val at = item.index - column.first
            if (item.key == lifted.id || at !in column.cards.indices) continue
            if (item.offset + item.size / 2f >= y) {
                next = at
                break
            }
            line = top + (item.offset + item.size - info.viewportStartOffset).toFloat()
        }
        val before = column.cards.drop(next).firstOrNull { it.id != lifted.id }?.id
        val above = column.cards.take(next).any { it.id != lifted.id }
        if (!above) line = head
        return BoardSlot(column.key, DropSlot(part, before, 0, end = before == null && above), line)
    }

    /** A card's bounds in root px, from its column's lazy list, null when it isn't laid out. */
    fun cardAt(at: Offset): Pair<BoardColumn, Pair<BoardCard, Offset>>? {
        val column = columns.firstOrNull { c -> bounds[c.key]?.contains(at) == true } ?: return null
        val b = bounds[column.key] ?: return null
        val info = lists[column.key]?.layoutInfo ?: return null
        val y = at.y - b.top + info.viewportStartOffset
        val item = info.visibleItemsInfo.firstOrNull { y >= it.offset && y < it.offset + it.size } ?: return null
        val card = column.cards.getOrNull(item.index - column.first)?.takeIf { it.id == item.key } ?: return null
        return column to (card to Offset(b.left + pad, b.top + item.offset - info.viewportStartOffset))
    }
}

/**
 * The board's long press and drag, seen before the columns' scrolling ([PointerEventPass.Initial]):
 * a finger held still on a card of a column that takes drops lifts it; from then on the touch is
 * the drag's (the lists don't scroll under it, the card's tap doesn't fire). Let go without moving,
 * it's the hold's: the card is selected ([hold], the rows' one rule, dZMelzwY), nothing dropped.
 * [origin]: the board's top-left in root px. The touch handler outlives recompositions (its keys
 * are [drag] and [listDrop]), so it calls the newest of the callbacks given: a drop goes by the
 * selection and the board as they are when it's let go, not at the first touch (6mdGTUh4).
 */
@Composable
fun Modifier.boardDrag(
    drag: BoardDrag,
    origin: () -> Offset,
    onLift: () -> Unit,
    onDrop: (id: String, slot: DropSlot) -> Unit,
    hold: () -> ((String) -> Unit)? = { null },
    /** Quick edit and Browse's lists, which take the card off the board (tasks.quick-edit, tasks.move). */
    listDrop: ListDrop? = null,
): Modifier {
    val originNow by rememberUpdatedState(origin)
    val liftNow by rememberUpdatedState(onLift)
    val dropNow by rememberUpdatedState(onDrop)
    val holdNow by rememberUpdatedState(hold)
    return boardDragInput(drag, { originNow() }, { liftNow() }, { id, slot -> dropNow(id, slot) }, { holdNow() }, listDrop)
}

private fun Modifier.boardDragInput(
    drag: BoardDrag,
    origin: () -> Offset,
    onLift: () -> Unit,
    onDrop: (id: String, slot: DropSlot) -> Unit,
    hold: () -> ((String) -> Unit)?,
    listDrop: ListDrop?,
): Modifier = pointerInput(drag, listDrop) {
    val slop = viewConfiguration.touchSlop
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        if (down.type != PointerType.Touch) return@awaitEachGesture
        val holdAt = down.uptimeMillis + viewConfiguration.longPressTimeoutMillis
        var last = down.uptimeMillis
        // Held still until the long-press time: else a scroll or a tap, not ours.
        while (true) {
            val event = withTimeoutOrNull((holdAt - last).coerceAtLeast(0L)) { awaitPointerEvent(PointerEventPass.Initial) } ?: break
            val change = event.changes.firstOrNull { it.id == down.id } ?: return@awaitEachGesture
            if (!change.pressed || change.isConsumed || (change.position - down.position).getDistance() > slop) return@awaitEachGesture
            last = change.uptimeMillis
        }
        val at = origin() + down.position
        val (column, hit) = drag.cardAt(at) ?: return@awaitEachGesture
        if (column.part == null && column.group == null) return@awaitEachGesture
        drag.lift(hit.first, column.key, at, hit.second)
        onLift()
        listDrop?.start(hit.first.id, alone = hit.first.row.apart || hit.first.row.task.parent != null)
        var moved = false
        var ended = false
        try {
            while (true) {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                val change = event.changes.firstOrNull { it.id == down.id } ?: break
                // An up already consumed is a cancelled pointer: nothing dropped or selected.
                val cancelled = change.isConsumed
                event.changes.forEach { it.consume() }
                drag.finger = origin() + change.position
                if ((change.position - down.position).getDistance() > slop) moved = true
                drag.away = listDrop?.move(drag.finger) == true
                if (!change.pressed) {
                    val card = drag.card
                    // Let go still: the hold's selection.
                    if (!moved) {
                        if (!cancelled && card != null) hold()?.invoke(card.id)
                        break
                    }
                    val slot = if (cancelled) null else drag.slot()
                    ended = true
                    val took = listDrop?.end(!cancelled && card != null) == true
                    // @feature:board.completed-column
                    if (!took && slot != null && card != null) {
                        if (slot.slot == CHECKS_OFF) {
                            listDrop?.checkOff(card.id)
                        } else {
                            drag.stay(slot)
                            onDrop(card.id, slot.slot)
                        }
                    }
                    break
                }
            }
        } finally {
            if (!ended) listDrop?.end(false)
            drag.clear()
        }
    }
}
