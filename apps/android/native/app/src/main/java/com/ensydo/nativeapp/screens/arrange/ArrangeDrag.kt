package com.ensydo.nativeapp.screens.arrange

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowsePlace

/** An area's key in the sheet: its id, or "Shared with you" and the unmade "Personal" by name. */
internal val BrowseArea.key: String get() = id ?: if (shared) "shared" else "personal"

/** A row's span on screen while dragging: its top and bottom in the root, px. */
internal data class Span(val top: Float, val bottom: Float) {
    val center: Float get() = (top + bottom) / 2f
}

/** What a drop sends: a list into an area at an index, or an area to an index among the user's own. */
internal sealed interface ArrangeMove {
    /** List [id] into [area] (null: no area) at [to] among the lists shown there now (`moveToArea`). */
    data class List(val id: String, val area: String?, val to: Int) : ArrangeMove

    /** Area [id] to [to] among the user's own areas (`moveArea`). */
    data class Area(val id: String, val to: Int) : ArrangeMove
}

/**
 * Arrange's drag (the web's ArrangeSheet with lib/area-drag): a list among its area's lists, into
 * another area (among its lists, or onto its heading: to its end) where its [BrowsePlace.reach]
 * lets it go; an area among the user's own ([BrowseArea.movable]). While one is dragged the rows
 * show the new order; it stays after the drop until Browse's model changes ([settle]).
 */
@Stable
internal class ArrangeDrag {
    /** The list ids by area key while a list is dragged or dropped, until the model changes. */
    var lists by mutableStateOf<Map<String, kotlin.collections.List<String>>?>(null)
        private set

    /** The movable areas' keys in order while one is dragged or dropped. */
    var areas by mutableStateOf<kotlin.collections.List<String>?>(null)
        private set

    /** The row being dragged: `l:<id>` or `h:<area key>`. */
    var dragging by mutableStateOf<String?>(null)
        private set

    /** The groups as shown: each area with its lists, in the order being dragged to. */
    fun shown(groups: kotlin.collections.List<BrowseArea>): kotlin.collections.List<Pair<BrowseArea, kotlin.collections.List<BrowsePlace>>> {
        val byKey = groups.associateBy { it.key }
        val movable = groups.filter { it.movable != null }
        val moved = areas?.mapNotNull { byKey[it] }?.takeIf { it.size == movable.size } ?: movable
        var i = 0
        val ordered = groups.map { if (it.movable != null) moved[i++] else it }
        val places = groups.flatMap { it.lists }.associateBy { it.id }
        return ordered.map { g -> g to (lists?.get(g.key)?.mapNotNull { places[it] } ?: g.lists) }
    }

    /**
     * Browse's model is [groups] now: once it shows the dropped order (saved; a list moved to
     * another area takes two writes), or when [force]d (a drop the core didn't take), show the
     * lists as they are.
     */
    fun settle(groups: kotlin.collections.List<BrowseArea>, force: Boolean = false) {
        if (dragging != null) return
        val l = lists
        if (l != null && (force || groups.all { g -> l[g.key].orEmpty() == g.lists.map { it.id } })) lists = null
        val a = areas
        if (a != null && (force || a == groups.filter { it.movable != null }.map { it.key })) areas = null
    }

    fun startList(id: String, groups: kotlin.collections.List<BrowseArea>) {
        dragging = "l:$id"
        lists = groups.associate { g -> g.key to g.lists.map { it.id } }
    }

    fun startArea(key: String, groups: kotlin.collections.List<BrowseArea>) {
        dragging = "h:$key"
        areas = groups.filter { it.movable != null }.map { it.key }
    }

    /**
     * The finger at [y] (root px), with each row's [spans] (by row key) as laid out: a dragged list
     * goes to the end of an area whose heading it's over, else among the lists of the area it's
     * over, after those whose middle is above it; a dragged area after the other movable areas
     * whose middle is above it.
     */
    fun move(y: Float, groups: kotlin.collections.List<BrowseArea>, spans: Map<String, Span>) {
        val key = dragging ?: return
        if (key.startsWith("h:")) {
            val order = areas ?: return
            val me = key.removePrefix("h:")
            val others = order.filter { it != me }
            val shown = shown(groups).associate { (g, ls) -> g.key to ls }
            val at = others.count { k -> spanOf(k, shown[k].orEmpty(), spans)?.let { it.center < y } == true }
            areas = others.toMutableList().apply { add(at, me) }
            return
        }
        val id = key.removePrefix("l:")
        val order = lists ?: return
        val list = groups.flatMap { it.lists }.firstOrNull { it.id == id } ?: return
        val from = groups.firstOrNull { g -> g.lists.any { it.id == id } } ?: return
        val shown = shown(groups)
        val head = shown.firstOrNull { (g, _) -> spans["h:${g.key}"]?.let { y in it.top..it.bottom } == true }?.first
        val area = head ?: shown.firstOrNull { (g, ls) -> spanOf(g.key, ls, spans)?.let { y in it.top..it.bottom } == true }?.first ?: return
        if (!list.reach.mayGo(from, area, list.asks)) return
        val rest = order.mapValues { (_, ids) -> ids.filter { it != id } }
        val there = rest[area.key].orEmpty()
        val at = if (head != null) there.size else there.count { x -> spans["l:$x"]?.let { it.center < y } == true }
        lists = rest + (area.key to there.toMutableList().apply { add(at, id) })
    }

    /** Let go: what to send, if anything moved; the new order stays until the model changes. */
    fun end(groups: kotlin.collections.List<BrowseArea>): ArrangeMove? {
        val key = dragging ?: return null
        dragging = null
        if (key.startsWith("h:")) {
            val me = key.removePrefix("h:")
            val area = groups.firstOrNull { it.key == me } ?: return null
            val at = areas?.indexOf(me) ?: -1
            if (at < 0 || area.id == null || area.movable?.at == at) return null.also { areas = null }
            return ArrangeMove.Area(area.id, at)
        }
        val id = key.removePrefix("l:")
        val order = lists ?: return null
        val to = order.entries.firstOrNull { (_, ids) -> id in ids } ?: return null.also { lists = null }
        val area = groups.firstOrNull { it.key == to.key } ?: return null.also { lists = null }
        val at = to.value.indexOf(id)
        if (area.lists.indexOfFirst { it.id == id } == at) return null.also { lists = null }
        return ArrangeMove.List(id, area.id, at)
    }

    fun cancel() {
        dragging = null
        lists = null
        areas = null
    }

    /** An area's block: its heading to its last list (as shown). */
    private fun spanOf(key: String, lists: kotlin.collections.List<BrowsePlace>, spans: Map<String, Span>): Span? {
        val rows = listOfNotNull(spans["h:$key"]) + lists.mapNotNull { spans["l:${it.id}"] }
        if (rows.isEmpty()) return null
        return Span(rows.minOf { it.top }, rows.maxOf { it.bottom })
    }
}

/**
 * One step up or down for the row [key] (`l:<id>` or `h:<area key>`) without dragging, for TalkBack:
 * a list among its area's lists, and past the first or last one into the next area it may go to; an
 * area among the user's own. Null: there's nowhere to go that way.
 */
internal fun arrangeStep(key: String, up: Boolean, groups: List<BrowseArea>): ArrangeMove? {
    val by = if (up) -1 else 1
    if (key.startsWith("h:")) {
        val own = groups.filter { it.movable != null }
        val at = own.indexOfFirst { it.key == key.removePrefix("h:") }
        val id = own.getOrNull(at)?.id ?: return null
        return (at + by).takeIf { it in own.indices }?.let { ArrangeMove.Area(id, it) }
    }
    val id = key.removePrefix("l:")
    val g = groups.indexOfFirst { area -> area.lists.any { it.id == id } }
    val from = groups.getOrNull(g) ?: return null
    val at = from.lists.indexOfFirst { it.id == id }
    if (at + by in from.lists.indices) return ArrangeMove.List(id, from.id, at + by)
    val list = from.lists[at]
    val next = (if (up) groups.take(g).asReversed() else groups.drop(g + 1)).firstOrNull { list.reach.mayGo(from, it, list.asks) } ?: return null
    return ArrangeMove.List(id, next.id, if (up) next.lists.size else 0)
}
