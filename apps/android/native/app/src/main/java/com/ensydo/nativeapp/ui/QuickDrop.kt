package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect

/**
 * Quick edit (aflUdm3v, the web's `drag.svelte.ts` `#aimQuick`): while a task is dragged, a
 * target above the bar. The finger on it lights it ([State.Hover]); held there [HOLD_MS] it
 * opens ([State.Open]) into the common changes, the one under the finger lit ([target]); let go
 * on one, only that changes ([ListDrop.onQuick]). While the finger is on it the list under the
 * row makes no room and doesn't scroll. [ListDrop] feeds it the finger; [QuickEdit] draws it and
 * says where it and its options are.
 */
@Stable
class QuickDrop {
    enum class State { Off, Hover, Open }

    /** The dragged task, while a drag goes on. */
    var task by mutableStateOf<String?>(null)
        private set
    var state by mutableStateOf(State.Off)
        private set

    /** The option under the finger while it's open. */
    var target by mutableStateOf<String?>(null)
        private set

    /** Where Quick edit is, in the root (its pill, or the open card). */
    var bounds: Rect = Rect.Zero

    /** Its options' places in the root, by id (`done` too). */
    val options = HashMap<String, Rect>()

    /** The room around the open card the finger may stray into (the web's `QUICK_SLACK`), px. */
    var slack: Float = 0f

    fun start(task: String) {
        this.task = task
        state = State.Off
        target = null
    }

    /**
     * The finger moved to [p] (root): true while it's on Quick edit. The slack around the open
     * card stops at [keepOut] (Browse's button), which stays a target of its own.
     */
    fun move(p: Offset, keepOut: Rect = Rect.Zero): Boolean {
        if (task == null) return false
        val m = if (state == State.Open) slack else 0f
        val inside = bounds != Rect.Zero &&
            p.x >= bounds.left - m && p.x <= bounds.right + m && p.y >= bounds.top - m && p.y <= bounds.bottom + m &&
            (bounds.contains(p) || !keepOut.contains(p))
        if (!inside) {
            state = State.Off
            target = null
            return false
        }
        if (state == State.Off) state = State.Hover
        target = if (state == State.Open) options.entries.firstOrNull { it.value.contains(p) }?.key else null
        return true
    }

    /** Held on it [HOLD_MS]: it opens. */
    fun open() {
        if (state == State.Hover) state = State.Open
    }

    /** The drag ended ([dropped]: let go, not cancelled): the option let go on, else null. */
    fun end(dropped: Boolean): String? {
        val t = target.takeIf { dropped && state == State.Open }
        task = null
        state = State.Off
        target = null
        return t
    }

    companion object {
        /** How long the finger rests on it before it opens (the web's `QUICK_HOLD_MS`). */
        const val HOLD_MS = 250L

        /**
         * Whether letting [task] go on [option] lets the selection [picked] go: Done, a section or a
         * list made to several, as the bulk bar's do (`#quickDropped`); a day or a priority keeps it.
         */
        fun clearsSelection(task: String, option: String, picked: Set<String>): Boolean =
            picked.size > 1 && task in picked && (option == "done" || option.startsWith("s:") || option.startsWith("l:"))
    }
}
