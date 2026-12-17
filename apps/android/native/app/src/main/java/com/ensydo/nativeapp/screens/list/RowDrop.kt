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
)

/** A laid-out item of the list's page: its key, top and bottom in the list's offset space. */
data class LaidOut(val key: Any, val top: Int, val bottom: Int)

/** A part a task can be dropped in (grouped by section: the tasks without a section, a section's). */
fun takesDrop(model: ListModel, part: String): Boolean =
    model.options.group == "section" && (part == "none" || part.startsWith("sec:"))

/**
 * Whether the row of [id] in [part] can be dragged: a top-level task of a part that takes drops.
 * A list read by windows too: a slot names the task it goes before, which is always read.
 */
fun canDrag(model: ListModel, part: String, id: String): Boolean =
    takesDrop(model, part) &&
        model.parts.firstOrNull { it.key == part }?.rows?.any { it.task.id == id && it.depth == 0 } == true

/**
 * The places a top-level task of part [from] can be let go among [items] on screen:
 * before each top-level row, after a part's last row, and at the top of a part with no row shown
 * (empty or folded). Sorted by date or priority, a new place in its own part takes the
 * neighbour's date or priority (the core's drop, the web's `adoptChanges`), so its own part
 * offers every place; into another part only the section changes, so only the other parts'
 * tops are offered. Sorted otherwise, a task keeps its place in its own part.
 */
fun dropSlots(model: ListModel, folded: Set<String>, from: String, items: List<LaidOut>): List<DropSlot> {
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
        val at = rows.indexOfFirst { !it.placeholder && it.task.id == key.substring(cut + 1) }
        if (at < 0) continue
        if (rows[at].depth == 0) out += DropSlot(part, rows[at].task.id, item.top)
        // After the part's last row.
        if (at == rows.lastIndex) out += DropSlot(part, null, item.bottom, end = true)
    }
    return out
}

/** The slot nearest to [y] (the finger, in the list's offset space). */
fun nearestSlot(slots: List<DropSlot>, y: Int): DropSlot? = slots.minByOrNull { kotlin.math.abs(it.y - y) }
