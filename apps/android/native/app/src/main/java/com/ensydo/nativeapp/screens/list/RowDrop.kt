package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.ui.StuckHead

/**
 * Where a task row dragged on a list's page can be let go (the web's drag `#dropped`): a place
 * among the top-level rows of a part, as the core's batch `drop` takes it. This is only geometry
 * of what is on screen; the core reads the part again and decides the order and the section.
 */
data class DropSlot(
    /** The part's key (`none`, `sec:<id>` or `pinned`). */
    val part: String,
    /** The top-level task it goes right before; null: the part's top, or its end when [end]. */
    val before: String?,
    /** Where its line goes: the item-offset space of the list's layout. */
    val y: Int,
    /** At the part's end (after its last row). */
    val end: Boolean = false,
    /**
     * Where a subtask dragged out of its parent started (tasks.unnest): let go there, it stays a
     * subtask and nothing is dropped (the web's `staysNested`).
     */
    val stays: Boolean = false,
    /** A place among the part's rows; false: wherever its sorting puts it (a smart view's board's other column). */
    val placed: Boolean = true,
    /** The other selected tasks dragged along (the web's `#droppedMany`): they go there too. */
    val with: List<String> = emptyList(),
)

/** The part of a list's pinned tasks, in the order they were pinned whatever the list's sorting. */
private const val PINNED = "pinned"

/**
 * The Completed section: its tasks can be dragged out of it, into a section (they open again); an
 * open one let go on it is checked off ([overDone]).
 */
internal const val DONE = "done"

/** What's [laid] out with the title that stays under the header in its own place's stead: it's what a finger is over. */
internal fun StuckHead?.over(laid: List<LaidOut>): List<LaidOut> {
    val (section, top, bottom) = this?.now() ?: return laid
    return listOf(LaidOut("head:$section", top, bottom)) + laid.filter { it.key != "head:$section" }
}

/** An open task over Completed (the web's `COMPLETE`): let go there it's checked off, and nothing else of it changes. */
internal val CHECKS_OFF = DropSlot(DONE, null, 0)

/** A step down past Pinned's end ([dropStep]): only unpinned, so it's back in its own section, at its own place. */
internal val UNPINS = DropSlot("unpin", null, 0)

/** Whether [y] is on the Completed section: its heading or a row of it, among [items]. */
fun overDone(items: List<LaidOut>, y: Int): Boolean =
    items.any { y >= it.top && y < it.bottom && (it.key == "head:$DONE" || (it.key as? String)?.startsWith("$DONE/") == true) }

/**
 * Whether the page offers Completed as a heading of its own while an open task is dragged: a list
 * or an area by section that shows no Completed section (`DoneSection.svelte`'s dashed one).
 */
fun offersDone(model: ListModel): Boolean =
    model.options.group == "section" && !model.board && model.parts.none { it.key == DONE }

/** A laid-out item of the list's page: its key, top and bottom in the list's offset space. */
data class LaidOut(val key: Any, val top: Int, val bottom: Int)

/** A part a task can be dropped in (grouped by section: the tasks without a section, a section's, the pinned ones). */
fun takesDrop(model: ListModel, part: String): Boolean =
    model.options.group == "section" && (part == "none" || part == PINNED || part.startsWith("sec:"))

/**
 * Whether the row of [id] in [part] can be dragged: a task of a part that takes drops, top-level
 * or an open subtask (dragged out of its parent, tasks.unnest: the web's `canDragOut`), or a
 * completed one of the Completed section (dragged into a section, it's open again).
 * A list read by windows too: a slot names the task it goes before, which is always read.
 */
fun canDrag(model: ListModel, part: String, id: String): Boolean {
    if (!takesDrop(model, part) && (part != DONE || model.options.group != "section")) return false
    val rows = model.parts.firstOrNull { it.key == part }?.rows ?: return false
    val at = rows.indexOfTask(id)
    // (One the user may only look at stays: share.look-only.)
    if (at < 0 || rows[at].task.lookOnly) return false
    if (rows[at].depth == 0) return true
    if (part == DONE) return false
    // A subtask: open, under an open task (the web's `canDragOut`; the part is the list's).
    val top = topOf(rows, at)
    return !rows[at].task.done && top != null && !rows[top].task.done
}

/** The next top-level row after row [at]: its index, [rows]' size past the end; null when a row between isn't read. */
private fun nextTop(rows: List<PartRow>, at: Int): Int? {
    var k = at + 1
    while (k < rows.size) {
        if (rows[k].placeholder) return null
        if (rows[k].depth == 0) return k
        k++
    }
    return k
}

/** The top-level row a subtask's row [at] is under; null when it isn't read. */
private fun topOf(rows: List<PartRow>, at: Int): Int? {
    var k = at
    while (k >= 0 && rows[k].depth > 0) k--
    return k.takeIf { it >= 0 && !rows[it].placeholder }
}

/** Whether [id]'s row in [part] is a subtask, under its parent or shown apart from it: dragged, it goes alone (the web's `#withOthers`). */
fun goesAlone(model: ListModel, part: String, id: String): Boolean =
    model.parts.firstOrNull { it.key == part }?.rows?.let { rows -> rows.indexOfTask(id).let { it >= 0 && (rows[it].depth > 0 || rows[it].apart) } } == true

/** Whether [id]'s row in [part] is a subtask under its parent: dragged, it goes out of it (tasks.unnest). Read once, when it lifts. */
fun draggedOut(model: ListModel, part: String, id: String): Boolean =
    model.parts.firstOrNull { it.key == part }?.rows?.let { rows -> rows.indexOfTask(id).let { it >= 0 && rows[it].depth > 0 } } == true

/**
 * The places a top-level task of part [from] can be let go among [items] on screen:
 * before each top-level row, after a part's last row, and at the top of a part with no row shown
 * (empty or folded). Sorted by date or priority, a new place in its own part takes the
 * neighbour's date or priority (the core's drop, the web's `adoptChanges`), so its own part
 * offers every place; into another part only the section changes, so only the other parts'
 * tops are offered. Sorted otherwise, a task keeps its place in its own part. Pinned offers every
 * place whatever the sorting (while it shows: with nothing pinned there's no Pinned), but none to
 * a completed task ([done]). While no task is without a section their part isn't on the page: it's
 * offered where it would start, below Pinned (the web always shows it): by [own], the items'
 * places in the list ([items] may have a title that stays under the header, [over]).
 */
fun dropSlots(model: ListModel, folded: Set<String>, from: String, items: List<LaidOut>, out: String? = null, done: Boolean = from == DONE, own: List<LaidOut> = items): List<DropSlot> {
    // A subtask [out] dragged out of its parent (tasks.unnest) becomes a task of the part it shows
    // in: in manual order every place there, sorted only its top (the sorting places it). The other
    // parts take it as any task (in another section it stays a subtask, shown there). Where it
    // started, it stays.
    if (out != null) {
        val manual = model.options.sort == "manual"
        val start = items.firstOrNull { it.key == "$from/$out" }
        // Anywhere between its top task and the next one is where it is now: there it stays too
        // (the web's same place in the drag order).
        val rows = model.parts.firstOrNull { it.key == from }?.rows.orEmpty()
        val after = rows.indexOfTask(out).let { at -> if (at < 0) null else nextTop(rows, at) }
        val places = dropSlots(model.copy(options = model.options.copy(sort = "manual")), folded, from, items, own = own)
            .filter { it.part == from && !(after != null && (if (after < rows.size) it.before == rows[after].task.id else it.end)) }
            .let { all -> if (manual || from == PINNED) all else all.take(1).map { it.copy(before = null, end = false) } }
        // First, so a tie stays.
        val others = dropSlots(model, folded, from, items, own = own).filter { it.part != from }
        return listOfNotNull(start?.let { DropSlot(from, null, it.top, stays = true) }) + places + others
    }
    val manual = model.options.sort == "manual"
    val adopts = model.options.sort == "due" || model.options.sort == "priority"
    // Every place of a part: in manual order, in Pinned, or its own part when a place takes a neighbour's value.
    fun everyPlace(part: String) = manual || part == PINNED || (adopts && part == from)
    fun takes(part: String) = takesDrop(model, part) && !(part == PINNED && done)
    val byKey = model.parts.associateBy { it.key }
    val out = ArrayList<DropSlot>()
    for (item in items) {
        val key = item.key as? String ?: continue
        if (key.startsWith("head:")) {
            val part = key.removePrefix("head:")
            val rows = byKey[part]?.rows ?: continue
            if (!takes(part) || (part == from && !manual)) continue
            // No row of it shown (empty or folded), or sorted: the drop goes to its top.
            if (rows.isEmpty() || part in folded || !everyPlace(part)) out += DropSlot(part, null, item.bottom)
            continue
        }
        val cut = key.indexOf('/')
        if (cut < 0) continue
        val part = key.substring(0, cut)
        if (!everyPlace(part) || !takes(part)) continue
        val rows = byKey[part]?.rows ?: continue
        val at = rows.indexOfTask(key.substring(cut + 1))
        if (at < 0) continue
        if (rows[at].depth == 0) out += DropSlot(part, rows[at].task.id, item.top)
        // After the part's last row.
        if (at == rows.lastIndex) out += DropSlot(part, null, item.bottom, end = true)
    }
    if ("none" !in byKey && takes("none")) noneStarts(model, own)?.let { out += DropSlot("none", null, it) }
    return out
}

/** Where the tasks without a section would start: below Pinned's room, else at the first part's top; null when that isn't on screen. */
private fun noneStarts(model: ListModel, items: List<LaidOut>): Int? {
    val first = model.parts.firstOrNull()?.key ?: return null
    if (first == PINNED) return items.firstOrNull { it.key == "after:$PINNED" }?.bottom
    return items.firstOrNull { it.key == "gap:$first" || it.key == "head:$first" }?.top
}

/**
 * One step [up] or down for the row of [id], as TalkBack moves it (it can't drag): past the next
 * top-level row of its part where that has every place, else into the part before or after. Null
 * when there's nowhere to go, or the rows beside it in a long list aren't read yet. While Pinned
 * shows, a step up from the first part pins an open task (last in Pinned), as dragging it there
 * does; one down past Pinned's end unpins it where it was ([UNPINS]), so up and down again
 * changes nothing else of it.
 */
fun dropStep(model: ListModel, id: String, up: Boolean): DropSlot? {
    val at = model.parts.indexOfFirst { canDrag(model, it.key, id) }
    if (at < 0) return null
    val part = model.parts[at]
    // A subtask isn't stepped out of its parent.
    if (part.key == DONE || draggedOut(model, part.key, id)) return null
    val manual = model.options.sort == "manual"
    if (manual || part.key == PINNED || model.options.sort == "due" || model.options.sort == "priority") {
        val rows = part.rows
        // The next top-level row from [i] on; past the rows' end when there's none, null when it isn't read.
        fun top(i: Int, by: Int): Int? {
            var k = i + by
            while (k in rows.indices) {
                val row = rows[k]
                if (row.placeholder) return null
                if (row.depth == 0) return k
                k += by
            }
            return k
        }
        val next = top(rows.indexOfTask(id), if (up) -1 else 1) ?: return null
        if (next in rows.indices) {
            if (up) return DropSlot(part.key, rows[next].task.id, 0)
            val after = top(next, 1) ?: return null
            return if (after in rows.indices) DropSlot(part.key, rows[after].task.id, 0) else DropSlot(part.key, null, 0, end = true)
        }
    }
    if (part.key == PINNED) return if (up) null else UNPINS
    val open = !part.rows[part.rows.indexOfTask(id)].task.done
    val beside = (if (up) model.parts.subList(0, at).asReversed() else model.parts.drop(at + 1))
        .firstOrNull { takesDrop(model, it.key) && (it.key != PINNED || open) } ?: return null
    if (beside.key == PINNED) return DropSlot(PINNED, null, 0, end = true)
    return DropSlot(beside.key, null, 0, end = up && manual)
}

/** Whether [slot] is where the row of [id] already is: right before it, or after it and its subtasks. */
fun keepsPlace(model: ListModel, id: String, slot: DropSlot): Boolean {
    val rows = model.parts.firstOrNull { it.key == slot.part }?.rows ?: return false
    val at = rows.indexOfTask(id)
    if (at < 0) return false
    if (slot.before == id) return true
    var next = at + 1
    while (next in rows.indices && rows[next].depth > 0) next++
    return if (next in rows.indices) slot.before == rows[next].task.id else slot.end
}

/** Whether several dropped at [slot] leave the dragged one in its place: in its own part [from] of a sorted list (only the others may move, into it). */
fun sortedInPlace(model: ListModel, from: String, slot: DropSlot): Boolean =
    slot.part == from && from != PINNED && model.options.sort != "manual"

/** The slot nearest to [y] (the finger, in the list's offset space). */
fun nearestSlot(slots: List<DropSlot>, y: Int): DropSlot? = slots.minByOrNull { kotlin.math.abs(it.y - y) }

/**
 * The slot whose gap is nearest [y] while the rows make room (dZMelzwY): a slot below the lifted
 * row (its top [originTop], height [h]) opens its gap above its line, one above it below its line,
 * so each slot is measured at its gap's centre. That doesn't depend on the slot chosen, so it can't loop.
 */
fun nearestGap(slots: List<DropSlot>, y: Int, originTop: Int, h: Int): DropSlot? =
    slots.minByOrNull { kotlin.math.abs((if (it.y > originTop) it.y - h / 2 else it.y + h / 2) - y) }

/** A laid-out item of the list, by its place among all the items ([index]) and its top (item-offset space). */
data class Shown(val key: Any, val index: Int, val top: Int)

/**
 * How far each shown item moves while a row is lifted (dZMelzwY), so the rows make room where it
 * would drop instead of a line marking it: the items between where it was ([from], the lifted
 * item's index, [h] its height) and the slot (its line at [slotY]) move by [h], up behind it when
 * the slot is below, down when it's above. Items not in the map stay.
 */
fun dropShifts(items: List<Shown>, from: Int, h: Int, slotY: Int): Map<Any, Int> {
    val to = itemAtSlot(items, slotY)?.index ?: ((items.lastOrNull()?.index ?: from) + 1)
    return buildMap {
        for (s in items) {
            when (s.index) {
                in (from + 1) until to -> put(s.key, -h)
                in to until from -> put(s.key, h)
            }
        }
    }
}

/** The item right after the slot's line at [slotY]; null: none on screen. */
private fun itemAtSlot(items: List<Shown>, slotY: Int): Shown? = items.firstOrNull { it.top >= slotY - 1 }

/**
 * How far the let-go row (item [from], its [top] and height [h]) is from its place to the gap the
 * others made for it ([dropShifts]): it waits there for the new order.
 */
fun dropRest(items: List<Shown>, from: Int, top: Int, h: Int, slotY: Int): Int {
    val to = itemAtSlot(items, slotY)
    val line = to?.top ?: slotY
    return if (to != null && to.index <= from) line - top else line - h - top
}
