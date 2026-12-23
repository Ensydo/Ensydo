package com.ensydo.nativeapp.screens.board

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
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

/** Where a lifted card would go: [slot] in column [key], its line at [lineY] (root px). */
data class BoardSlot(val key: String, val slot: DropSlot, val lineY: Float)

/**
 * A card dragged across a board (the web's touch drag, `drag.svelte.ts`, between `BoardColumn`s):
 * held still for the long-press time, it lifts and follows the finger; over a section's column it
 * shows where it would go; let go there, the core's batch `drop` puts it ([onDrop]) and the next
 * board shows it there. Only UI state: the cards' places come from the columns' lazy lists.
 */
@Stable
class BoardDrag {
    /** The lifted card and the column it came from. */
    var card by mutableStateOf<BoardCard?>(null)
        private set
    var from by mutableStateOf<String?>(null)
        private set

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
        this.card = card
        from = column
        finger = at
        grip = at - cardTopLeft
    }

    /** The finger is off the board (on Quick edit, or Browse): nothing is dropped on it. */
    var away by mutableStateOf(false)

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
        if (!every) return if (own) null else BoardSlot(column.key, DropSlot(part, null, 0, placed = column.part != null), top)
        val info = list.layoutInfo
        val visible = info.visibleItemsInfo
        // The finger in the list's item space; the first card under it: past every laid-out card
        // whose middle is above it (the lifted one not counted), the cards before those all above.
        val y = finger.y - top + info.viewportStartOffset
        var next = visible.lastOrNull()?.index?.plus(1) ?: 0
        var line = top
        for (item in visible) {
            if (item.key == lifted.id || item.index >= column.cards.size) continue
            if (item.offset + item.size / 2f >= y) {
                next = item.index
                break
            }
            line = top + (item.offset + item.size - info.viewportStartOffset).toFloat()
        }
        val before = column.cards.drop(next).firstOrNull { it.id != lifted.id }?.id
        val above = column.cards.take(next).any { it.id != lifted.id }
        if (!above) line = top
        return BoardSlot(column.key, DropSlot(part, before, 0, end = before == null && above), line)
    }

    /** A card's bounds in root px, from its column's lazy list, null when it isn't laid out. */
    fun cardAt(at: Offset): Pair<BoardColumn, Pair<BoardCard, Offset>>? {
        val column = columns.firstOrNull { c -> bounds[c.key]?.contains(at) == true } ?: return null
        val b = bounds[column.key] ?: return null
        val info = lists[column.key]?.layoutInfo ?: return null
        val y = at.y - b.top + info.viewportStartOffset
        val item = info.visibleItemsInfo.firstOrNull { y >= it.offset && y < it.offset + it.size } ?: return null
        val card = column.cards.getOrNull(item.index)?.takeIf { it.id == item.key } ?: return null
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
                        if (slot.slot == CHECKS_OFF) listDrop?.checkOff(card.id) else onDrop(card.id, slot.slot)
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
