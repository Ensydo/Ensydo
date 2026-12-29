package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect

/**
 * A task dragged off its list onto another (tasks.move), as the web's sidebar takes it
 * (`drag.svelte.ts`, `#aimList`): held on the bar's Browse a moment, Browse opens and its lists
 * take the drop, lit under the finger (Browse's slide-to-pick rows); let go on one, the task
 * moves there; let go on Today, it goes to today keeping its time (the web's `#quickDropped`). Its
 * own list and the calendar take none. App owns it (it opens and closes Browse);
 * the list page feeds it the finger.
 */
@Stable
class ListDrop(private val picks: PickRegistry) {
    /** The bar's Browse button, in the root. */
    var browseSlot: Rect = Rect.Zero

    /** Where Browse's own column ends (px in the root), in a window with one; 0: Browse is the bar's sheet. */
    var columnEnd = 0f

    /** The bulk bar's top in the root while tasks are selected: Quick edit sits above it. */
    var bulkTop by mutableStateOf<Float?>(null)

    /** The finger is on the Browse button: App opens Browse after [DWELL_MS]. */
    var onSlot by mutableStateOf(false)
        private set

    /** Browse is open for this drag: the list under it takes no drop. */
    var browsing by mutableStateOf(false)
        private set

    /** The Inbox's list id, for its row. */
    var inbox: () -> String? = { null }

    /** The list on screen, which takes no drop. */
    var current: () -> String? = { null }
    var onOpen: () -> Unit = {}
    var onClose: () -> Unit = {}
    var onMove: (task: String, list: String) -> Unit = { _, _ -> }

    /** Let go on Completed (a list's section, a board's column): checked off, as on Quick edit's Done (the web's `COMPLETE`). */
    fun checkOff(task: String) = onQuick(task, "done")

    /** Let go on Today: the core puts it on today. */
    var onToday: (task: String) -> Unit = {}

    /** Quick edit above the bar (tasks.quick-edit): let go on one of its options, the core sets it. */
    val quick = QuickDrop()
    var onQuick: (task: String, option: String) -> Unit = { _, _ -> }

    private var task: String? = null

    /** The task dragged (last) takes no other selected one along. */
    var alone = false
        private set
    private var from: String? = null

    /** What's dragged, drawn over Browse while that's open ([dragCopy]). */
    var copy by mutableStateOf<DragCopy?>(null)

    /** The bar's top in the root, or the bulk bar's above it; null while there's no bar. */
    val barTop: Float? get() = listOfNotNull(browseSlot.takeIf { it != Rect.Zero }?.top, bulkTop).minOrNull()

    /** The Browse row lit as the target, null for none. */
    val lit: String? get() = picks.lit?.takeIf { task != null }

    /** Lifts [task]; [alone]: a subtask, which takes no other selected task along (the web's `#withOthers`). */
    fun start(task: String, alone: Boolean = false) {
        this.task = task
        this.alone = alone
        quick.start(task)
        from = current()
        onSlot = false
        browsing = false
    }

    /** The finger moved to [p] (root): true while it's off the list (on Quick edit, on Browse's button, or Browse is open). */
    fun move(p: Offset): Boolean {
        if (task == null) return false
        // (Browse's own column is always open: over it the drag is its, back over the list the list's.)
        if (columnEnd > 0f) if (p.x < columnEnd) browse() else closed()
        if (!browsing && quick.move(p, browseSlot)) {
            onSlot = false
            return true
        }
        onSlot = browseSlot.contains(p)
        if (browsing) {
            picks.slide(p) { at ->
                val key = picks.at(at)?.takeIf { targetOf(it) != null }
                if (key != picks.lit) picks.lit = key
            }
        }
        return onSlot || browsing
    }

    /** Over Browse's own column: what Quick edit had lit isn't let go on. */
    private fun browse() {
        if (!browsing) quick.start(task ?: return)
        browsing = true
    }

    /** Opens Browse for the drag (after the dwell on its button). */
    fun open() {
        if (task == null || browsing) return
        browsing = true
        // Lit only by this drag's finger (the bar's slide-pick may have left one).
        picks.lit = null
        onOpen()
    }

    /** Browse closed some other way (back) mid-drag: the list takes the drop again. */
    fun closed() {
        if (!browsing) return
        browsing = false
        picks.rest()
        picks.lit = null
    }

    /**
     * The drag ended ([dropped] = let go, not cancelled): true when a list in Browse took it. Let go
     * on Quick edit, the list takes no drop and the row glides back: its option, if one, is set.
     */
    fun end(dropped: Boolean): Boolean {
        val t = task
        val option = quick.end(dropped)
        if (t != null && option != null) onQuick(t, option)
        val to = picks.lit?.let(::targetOf)
        val wasBrowsing = browsing
        task = null
        onSlot = false
        browsing = false
        if (wasBrowsing) {
            picks.rest()
            picks.lit = null
            onClose()
        }
        if (!dropped || t == null || to == null || !wasBrowsing) return false
        if (to == TODAY) onToday(t) else onMove(t, to)
        return true
    }

    /** The list a Browse row's key names ([TODAY] for Today), null when it takes no drop (its own list, a tool). */
    private fun targetOf(key: String): String? {
        val id = when {
            key == TODAY -> return TODAY
            key == "place:inbox" -> inbox()
            key.startsWith("list:") -> key.removePrefix("list:")
            else -> null
        }
        return id?.takeIf { it != from }
    }

    companion object {
        /** How long the finger rests on Browse's button before Browse opens (the bar's hold). */
        const val DWELL_MS = 420L

        /** Browse's Today row, which takes a drop as a date. */
        private const val TODAY = "place:today"
    }
}

val LocalListDrop = compositionLocalOf<ListDrop?> { null }
