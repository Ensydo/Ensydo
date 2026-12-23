package com.ensydo.nativeapp.screens.list

/**
 * Where a task row dragged on a list's page can be let go (the web's drag `#dropped`): a place
 * among the top-level rows of a part, as the core's batch `drop` takes it. This is only geometry
 * of what is on screen; the core reads the part again and decides the order and the section.
 */
data class DropSlot(
    /** The part's key (`none` or `sec:<id>`). */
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
)

/** A laid-out item of the list's page: its key, top and bottom in the list's offset space. */
data class LaidOut(val key: Any, val top: Int, val bottom: Int)

/** A part a task can be dropped in (grouped by section: the tasks without a section, a section's). */
fun takesDrop(model: ListModel, part: String): Boolean =
    model.options.group == "section" && (part == "none" || part.startsWith("sec:"))

/**
 * Whether the row of [id] in [part] can be dragged: a task of a part that takes drops, top-level
 * or an open subtask (dragged out of its parent, tasks.unnest: the web's `canDragOut`).
 * A list read by windows too: a slot names the task it goes before, which is always read.
 */
fun canDrag(model: ListModel, part: String, id: String): Boolean {
    if (!takesDrop(model, part)) return false
    val rows = model.parts.firstOrNull { it.key == part }?.rows ?: return false
    val at = rows.indexOfTask(id)
    if (at < 0) return false
    if (rows[at].depth == 0) return true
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

/** Whether [id]'s row in [part] is a subtask under its parent: dragged, it goes out of it (tasks.unnest). Read once, when it lifts. */
fun draggedOut(model: ListModel, part: String, id: String): Boolean =
    model.parts.firstOrNull { it.key == part }?.rows?.let { rows -> rows.indexOfTask(id).let { it >= 0 && rows[it].depth > 0 } } == true

/**
 * The places a top-level task of part [from] can be let go among [items] on screen:
 * before each top-level row, after a part's last row, and at the top of a part with no row shown
 * (empty or folded). Sorted by date or priority, a new place in its own part takes the
 * neighbour's date or priority (the core's drop, the web's `adoptChanges`), so its own part
 * offers every place; into another part only the section changes, so only the other parts'
 * tops are offered. Sorted otherwise, a task keeps its place in its own part.
 */
fun dropSlots(model: ListModel, folded: Set<String>, from: String, items: List<LaidOut>, out: String? = null): List<DropSlot> {
    // A subtask [out] dragged out of its parent (tasks.unnest) becomes a task of the part it shows
    // in: in manual order every place there, sorted only its top (the sorting places it); none in
    // the others (the core's drop takes it out only there). Where it started, it stays.
    if (out != null) {
        val manual = model.options.sort == "manual"
        val own = items.firstOrNull { it.key == "$from/$out" }
        // Anywhere between its top task and the next one is where it is now: there it stays too
        // (the web's same place in the drag order).
        val rows = model.parts.firstOrNull { it.key == from }?.rows.orEmpty()
        val after = rows.indexOfTask(out).let { at -> if (at < 0) null else nextTop(rows, at) }
        val places = dropSlots(model.copy(options = model.options.copy(sort = "manual")), folded, from, items)
            .filter { it.part == from && !(after != null && (if (after < rows.size) it.before == rows[after].task.id else it.end)) }
            .let { all -> if (manual) all else all.take(1).map { it.copy(before = null, end = false) } }
        // First, so a tie stays.
        return listOfNotNull(own?.let { DropSlot(from, null, it.top, stays = true) }) + places
    }
    val manual = model.options.sort == "manual"
    val adopts = model.options.sort == "due" || model.options.sort == "priority"
    // Every place of a part: in manual order, or its own part when a place takes a neighbour's value.
    fun everyPlace(part: String) = manual || (adopts && part == from)
    val byKey = model.parts.associateBy { it.key }
    val out = ArrayList<DropSlot>()
    for (item in items) {
        val key = item.key as? String ?: continue
        if (key.startsWith("head:")) {
            val part = key.removePrefix("head:")
            val rows = byKey[part]?.rows ?: continue
            if (!takesDrop(model, part) || (part == from && !manual)) continue
            // No row of it shown (empty or folded), or sorted: the drop goes to its top.
            if (rows.isEmpty() || part in folded || !manual) out += DropSlot(part, null, item.bottom)
            continue
        }
        val cut = key.indexOf('/')
        if (cut < 0) continue
        val part = key.substring(0, cut)
        if (!everyPlace(part) || !takesDrop(model, part)) continue
        val rows = byKey[part]?.rows ?: continue
        val at = rows.indexOfTask(key.substring(cut + 1))
        if (at < 0) continue
        if (rows[at].depth == 0) out += DropSlot(part, rows[at].task.id, item.top)
        // After the part's last row.
        if (at == rows.lastIndex) out += DropSlot(part, null, item.bottom, end = true)
    }
    return out
}

/**
 * One step [up] or down for the row of [id], as TalkBack moves it (it can't drag): past the next
 * top-level row of its part where that has every place, else into the part before or after. Null
 * when there's nowhere to go, or the rows beside it in a long list aren't read yet.
 */
fun dropStep(model: ListModel, id: String, up: Boolean): DropSlot? {
    val at = model.parts.indexOfFirst { canDrag(model, it.key, id) }
    if (at < 0) return null
    val part = model.parts[at]
    // A subtask isn't stepped out of its parent.
    if (draggedOut(model, part.key, id)) return null
    val manual = model.options.sort == "manual"
    if (manual || model.options.sort == "due" || model.options.sort == "priority") {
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
    val beside = (if (up) model.parts.subList(0, at).asReversed() else model.parts.drop(at + 1)).firstOrNull { takesDrop(model, it.key) } ?: return null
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
