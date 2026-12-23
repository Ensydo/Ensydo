package com.ensydo.nativeapp.ui

import android.content.Context
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.KeyboardShortcutInfo
import androidx.annotation.StringRes
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.R

// The hardware keyboard's shortcuts (features keys.*), the web's (WindowShortcuts.svelte,
// lib/task-keys.ts, the calendar's view.svelte.ts): one table of which key does what where
// ([KeyMap.bindings]), and one of how the overview (?) and the system's list (Meta+/) show them
// ([KeyMap.overview]). A new key is a line in each. What a key does is [KeyShortcuts]'s.
//
// Only keys nothing on screen took reach these (MainActivity.onKeyDown): a field being typed in
// types its letters, and a dialog, sheet or menu (a window of its own) has its keys, as on the
// web ("unless typing or a menu or dialog is open").
//
// Ctrl+\ (the web's sidebar) is not here: the app has no sidebar, on phones or tablets.

/** What a key does; [menu]: the open task's menu entry it picks, by the web's id (lib/task-keys.ts). */
enum class KeyAct(val menu: String? = null) {
    // Anywhere (keys.global, keys.search-palette, keys.shortcuts-dialog)
    Search, Palette, Settings, Undo, Close, Help,

    // Something new (keys.new-task, keys.new-note-habit-section)
    NewTask, NewNote, NewInInbox, NewRoutine, NewSection,

    // A page of tasks (keys.layout)
    Filter, ListLayout, BoardLayout,

    // The calendar (keys.calendar): its views, Plan, a page earlier or later, what shows, a new task on its day
    CalDay, CalWeek, CalMonth, CalDays, CalSchedule, CalPlan, CalEarlier, CalLater, CalLayers, CalAdd,

    // The open task (keys.complete-date-priority): its commands (the core's), Move to
    Complete, WontDo, Today, Tomorrow, Duplicate, Priority0, Priority1, Priority2, Priority3, Move,

    // The open task's menu (keys.task-menu-keys): its entry, as if picked. (A drawing's is greyed
    // out until this app can draw, Dm6amjU1: Shift+U does nothing yet, and the overview leaves it out.)
    Subtask("subtask"), Checklist("checklist"), Tag("tag"), Comment("comment"), Attach("attach"),
    Draw("draw"), Evening("evening"), When("when"), Deadline("deadline"), Assignee("assignee"),
    Pin("pin"), Link("link"), Follow("follow"), Activity("activity"), Convert("convert"), Delete("delete"),
}

/** Where a key does it: what's on screen. Looked up in this order; the first that applies wins. */
enum class KeyWhere {
    /** The calendar is on screen and no task is open (it takes its letters first, as on the web). */
    Calendar,

    /** A task is open (its card). */
    TaskOpen,

    /** No task is open. */
    NoTaskOpen,
    Anywhere,
}

/** A key as pressed: a character typed ([Typed], Shift makes a letter capital, as the web's `key`), Ctrl (or Meta) with a key ([Ctrl]), or a key that types nothing ([Code]). */
@Immutable
sealed interface Chord {
    data class Typed(val char: Char) : Chord
    data class Ctrl(val keyCode: Int) : Chord
    data class Code(val keyCode: Int) : Chord
}

/** [chord] does [act] [where]. */
@Immutable
data class KeyBinding(val chord: Chord, val act: KeyAct, val where: KeyWhere = KeyWhere.Anywhere)

/** A row of the overview: its words and its keys as shown ("Ctrl", "K"). */
@Immutable
data class KeyRow(@StringRes val label: Int, val keys: List<String>)

/** A group of the overview, under its heading. */
@Immutable
data class KeyGroup(@StringRes val title: Int, val rows: List<KeyRow>)

object KeyMap {
    private fun typed(c: Char, act: KeyAct, where: KeyWhere = KeyWhere.Anywhere) = KeyBinding(Chord.Typed(c), act, where)
    private fun ctrl(code: Int, act: KeyAct) = KeyBinding(Chord.Ctrl(code), act)
    private fun code(code: Int, act: KeyAct, where: KeyWhere = KeyWhere.Anywhere) = KeyBinding(Chord.Code(code), act, where)

    /** Every key, one line each. */
    val bindings: List<KeyBinding> = listOf(
        // @feature:keys.search-palette
        typed('/', KeyAct.Search),
        ctrl(KeyEvent.KEYCODE_K, KeyAct.Palette),
        // @feature:keys.global
        ctrl(KeyEvent.KEYCODE_COMMA, KeyAct.Settings),
        // @feature:tasks.undo
        ctrl(KeyEvent.KEYCODE_Z, KeyAct.Undo),
        code(KeyEvent.KEYCODE_ESCAPE, KeyAct.Close),
        // @feature:keys.shortcuts-dialog
        typed('?', KeyAct.Help),
        // @feature:keys.new-task
        typed('t', KeyAct.NewTask),
        // @feature:keys.new-note-habit-section
        typed('n', KeyAct.NewNote),
        typed('i', KeyAct.NewInInbox),
        typed('h', KeyAct.NewRoutine),
        typed('s', KeyAct.NewSection, KeyWhere.NoTaskOpen),
        // @feature:keys.layout
        typed('f', KeyAct.Filter),
        typed('l', KeyAct.ListLayout),
        typed('b', KeyAct.BoardLayout),
        // @feature:keys.calendar
        // (X is the web's 4 days: the app's run of days is 3, as the web's phone's.)
        typed('d', KeyAct.CalDay, KeyWhere.Calendar),
        typed('w', KeyAct.CalWeek, KeyWhere.Calendar),
        typed('m', KeyAct.CalMonth, KeyWhere.Calendar),
        typed('x', KeyAct.CalDays, KeyWhere.Calendar),
        typed('a', KeyAct.CalSchedule, KeyWhere.Calendar),
        typed('1', KeyAct.CalDay, KeyWhere.Calendar),
        typed('2', KeyAct.CalWeek, KeyWhere.Calendar),
        typed('3', KeyAct.CalMonth, KeyWhere.Calendar),
        typed('4', KeyAct.CalDays, KeyWhere.Calendar),
        typed('5', KeyAct.CalSchedule, KeyWhere.Calendar),
        typed('p', KeyAct.CalPlan, KeyWhere.Calendar),
        typed('j', KeyAct.CalLater, KeyWhere.Calendar),
        typed('k', KeyAct.CalEarlier, KeyWhere.Calendar),
        typed('l', KeyAct.CalLayers, KeyWhere.Calendar),
        typed('t', KeyAct.CalAdd, KeyWhere.Calendar),
        code(KeyEvent.KEYCODE_DPAD_RIGHT, KeyAct.CalLater, KeyWhere.Calendar),
        code(KeyEvent.KEYCODE_DPAD_LEFT, KeyAct.CalEarlier, KeyWhere.Calendar),
        // @feature:keys.complete-date-priority
        typed('c', KeyAct.Complete, KeyWhere.TaskOpen),
        typed('C', KeyAct.WontDo, KeyWhere.TaskOpen),
        typed('s', KeyAct.Today, KeyWhere.TaskOpen),
        typed('S', KeyAct.Tomorrow, KeyWhere.TaskOpen),
        typed('d', KeyAct.Duplicate, KeyWhere.TaskOpen),
        typed('0', KeyAct.Priority0, KeyWhere.TaskOpen),
        typed('1', KeyAct.Priority1, KeyWhere.TaskOpen),
        typed('2', KeyAct.Priority2, KeyWhere.TaskOpen),
        typed('3', KeyAct.Priority3, KeyWhere.TaskOpen),
        typed('m', KeyAct.Move),
        // @feature:keys.task-menu-keys
        typed('a', KeyAct.Subtask, KeyWhere.TaskOpen),
        typed('x', KeyAct.Checklist, KeyWhere.TaskOpen),
        typed('#', KeyAct.Tag, KeyWhere.TaskOpen),
        typed('r', KeyAct.Comment, KeyWhere.TaskOpen),
        typed('u', KeyAct.Attach, KeyWhere.TaskOpen),
        typed('U', KeyAct.Draw, KeyWhere.TaskOpen),
        typed('e', KeyAct.Evening, KeyWhere.TaskOpen),
        typed('w', KeyAct.When, KeyWhere.TaskOpen),
        typed('W', KeyAct.Deadline, KeyWhere.TaskOpen),
        typed('@', KeyAct.Assignee, KeyWhere.TaskOpen),
        typed('p', KeyAct.Pin, KeyWhere.TaskOpen),
        typed('L', KeyAct.Link, KeyWhere.TaskOpen),
        typed('F', KeyAct.Follow, KeyWhere.TaskOpen),
        typed('A', KeyAct.Activity, KeyWhere.TaskOpen),
        typed('N', KeyAct.Convert, KeyWhere.TaskOpen),
        // (Only Delete deletes: Backspace was too easy to press by accident.)
        code(KeyEvent.KEYCODE_FORWARD_DEL, KeyAct.Delete, KeyWhere.TaskOpen),
    )

    private const val CTRL = "Ctrl"

    /** The Delete key, as the overview shows it (its cap: "Entf" in German). */
    const val DEL = "Del"

    /** The overview's rows (the web's ShortcutsDialog, the keys this app has), in its groups and order. */
    val overview: List<KeyGroup> = listOf(
        KeyGroup(
            R.string.shortcuts_general,
            listOf(
                KeyRow(R.string.shortcut_new_task, listOf("T")),
                KeyRow(R.string.shortcut_new_below, listOf("T")),
                KeyRow(R.string.shortcut_new_in_inbox, listOf("I")),
                KeyRow(R.string.shortcut_new_note, listOf("N")),
                KeyRow(R.string.shortcut_new_habit, listOf("H")),
                KeyRow(R.string.shortcut_new_section, listOf("S")),
                KeyRow(R.string.shortcut_filter, listOf("F")),
                KeyRow(R.string.shortcut_list_view, listOf("L")),
                KeyRow(R.string.shortcut_board_view, listOf("B")),
                KeyRow(R.string.shortcut_search, listOf("/")),
                KeyRow(R.string.shortcut_search, listOf(CTRL, "K")),
                KeyRow(R.string.shortcut_commands, listOf(CTRL, "K", ">")),
                KeyRow(R.string.shortcut_settings, listOf(CTRL, ",")),
                KeyRow(R.string.shortcut_undo, listOf(CTRL, "Z")),
                KeyRow(R.string.shortcut_close, listOf("Esc")),
                KeyRow(R.string.shortcut_help, listOf("?")),
            ),
        ),
        KeyGroup(
            R.string.shortcuts_tasks,
            listOf(
                KeyRow(R.string.shortcut_submit_title, listOf("Enter")),
                KeyRow(R.string.shortcut_add_again, listOf("Shift", "Enter")),
                KeyRow(R.string.shortcut_to_description, listOf("Tab")),
                KeyRow(R.string.shortcut_keep_text, listOf("Alt", "Enter")),
                KeyRow(R.string.shortcut_finish, listOf(CTRL, "Enter")),
                KeyRow(R.string.shortcut_complete, listOf("C")),
                KeyRow(R.string.shortcut_today, listOf("S")),
                KeyRow(R.string.shortcut_tomorrow, listOf("Shift", "S")),
                KeyRow(R.string.shortcut_priority, listOf("0", "1", "2", "3")),
                KeyRow(R.string.shortcut_move, listOf("M")),
            ),
        ),
        KeyGroup(
            R.string.shortcuts_task_menu,
            listOf(
                KeyRow(R.string.add_subtask, listOf("A")),
                KeyRow(R.string.checklist_on, listOf("X")),
                KeyRow(R.string.add_tag, listOf("#")),
                KeyRow(R.string.comment_add, listOf("R")),
                KeyRow(R.string.attach_file, listOf("U")),
                KeyRow(R.string.quick_evening, listOf("E")),
                KeyRow(R.string.`when`, listOf("W")),
                KeyRow(R.string.deadline, listOf("Shift", "W")),
                KeyRow(R.string.pin_task, listOf("P")),
                KeyRow(R.string.copy_link, listOf("Shift", "L")),
                KeyRow(R.string.duplicate, listOf("D")),
                KeyRow(R.string.wontdo_action, listOf("Shift", "C")),
                KeyRow(R.string.follow_task, listOf("Shift", "F")),
                KeyRow(R.string.history_tab, listOf("Shift", "A")),
                KeyRow(R.string.convert_to_note, listOf("Shift", "N")),
                KeyRow(R.string.delete_task, listOf(DEL)),
            ),
        ),
    ).filter { it.rows.isNotEmpty() }

    /**
     * The key [e] is, or null: one held down (its repeats), Alt with anything but `#` and `@` (some
     * layouts type them with AltGr), Ctrl or Meta with Shift or Alt.
     */
    fun chordOf(e: KeyEvent): Chord? {
        if (e.action != KeyEvent.ACTION_DOWN || e.repeatCount != 0) return null
        if (e.isCtrlPressed || e.isMetaPressed) {
            return if (e.isAltPressed || e.isShiftPressed) null else Chord.Ctrl(e.keyCode)
        }
        when (e.keyCode) {
            KeyEvent.KEYCODE_ESCAPE, KeyEvent.KEYCODE_FORWARD_DEL,
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT,
            -> return if (e.isAltPressed || e.isShiftPressed) null else Chord.Code(e.keyCode)
        }
        // (A dead key, ´ before a letter, types nothing by itself.)
        val c = e.getUnicodeChar(e.metaState)
        if (c <= 0 || c and KeyCharacterMap.COMBINING_ACCENT != 0) return null
        val ch = c.toChar()
        if (ch.isWhitespace() || ch.isISOControl()) return null
        if (e.isAltPressed && ch != '#' && ch != '@') return null
        return Chord.Typed(ch)
    }

    /**
     * What [chord] does with [taskOpen] and the calendar on screen ([calendar]): of its bindings,
     * the first in [KeyWhere]'s order that applies there and [can] do now. Null: nothing (the key
     * goes on to the system).
     */
    fun resolve(chord: Chord, taskOpen: Boolean, calendar: Boolean, can: (KeyAct) -> Boolean): KeyAct? =
        KeyWhere.entries.firstNotNullOfOrNull { where ->
            val applies = when (where) {
                KeyWhere.Calendar -> calendar && !taskOpen
                KeyWhere.TaskOpen -> taskOpen
                KeyWhere.NoTaskOpen -> !taskOpen
                KeyWhere.Anywhere -> true
            }
            if (!applies) null else bindings.firstOrNull { it.chord == chord && it.where == where && can(it.act) }?.act
        }

    /** The overview for the system's list of this app's shortcuts (Meta+/, MainActivity), in the web's words. */
    fun systemGroups(context: Context): List<KeyboardShortcutGroup> = overview.map { g ->
        KeyboardShortcutGroup(
            context.getString(g.title),
            g.rows.mapNotNull { r -> systemInfo(context.getString(r.label), r.keys) },
        )
    }

    /** One row for the system: a key with Ctrl or none; not one the system can't show (Ctrl+K >, 0 1 2 3). */
    private fun systemInfo(label: String, keys: List<String>): KeyboardShortcutInfo? {
        val ctrl = keys.firstOrNull() == CTRL
        val rest = if (ctrl) keys.drop(1) else keys
        val shift = rest.firstOrNull() == "Shift"
        val key = (if (shift) rest.drop(1) else rest).singleOrNull() ?: return null
        val meta = (if (ctrl) KeyEvent.META_CTRL_ON else 0) or (if (shift) KeyEvent.META_SHIFT_ON else 0)
        val named = NAMED[key]
        return when {
            named != null -> KeyboardShortcutInfo(label, named, meta)
            key.length == 1 -> KeyboardShortcutInfo(label, key[0].lowercaseChar(), meta)
            else -> null
        }
    }

    /** Keys shown by name, as the system knows them. */
    private val NAMED = mapOf(
        "Esc" to KeyEvent.KEYCODE_ESCAPE,
        DEL to KeyEvent.KEYCODE_FORWARD_DEL,
        "Enter" to KeyEvent.KEYCODE_ENTER,
        "Tab" to KeyEvent.KEYCODE_TAB,
        "," to KeyEvent.KEYCODE_COMMA,
        "/" to KeyEvent.KEYCODE_SLASH,
        "K" to KeyEvent.KEYCODE_K,
        "Z" to KeyEvent.KEYCODE_Z,
    )
}
