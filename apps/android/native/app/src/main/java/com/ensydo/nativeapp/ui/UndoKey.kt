package com.ensydo.nativeapp.ui

import android.content.Context
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.KeyboardShortcutInfo
import com.ensydo.nativeapp.R

/**
 * Ctrl+Z on a hardware keyboard (the web's Ctrl+Z / ⌘Z, WindowShortcuts.svelte): the last change
 * that still shows its Undo is undone. A field that has the focus takes it first (its own text's
 * undo); only an unhandled one reaches the activity.
 */
// @feature:tasks.undo
fun isUndoKey(keyCode: Int, event: KeyEvent): Boolean =
    keyCode == KeyEvent.KEYCODE_Z && event.repeatCount == 0 &&
        (event.isCtrlPressed || event.isMetaPressed) && !event.isAltPressed && !event.isShiftPressed

/** Ctrl+K (⌘K) on a hardware keyboard, the web's command palette: search with its commands. */
// @feature:views.command-palette
fun isPaletteKey(keyCode: Int, event: KeyEvent): Boolean =
    keyCode == KeyEvent.KEYCODE_K && event.repeatCount == 0 &&
        (event.isCtrlPressed || event.isMetaPressed) && !event.isAltPressed && !event.isShiftPressed

/** `/` on a hardware keyboard that no field typed (the web's shortcut): search, as Ctrl+K opens it. */
// @feature:search.open-shortcut
fun isSearchKey(keyCode: Int, event: KeyEvent): Boolean =
    keyCode == KeyEvent.KEYCODE_SLASH && event.hasNoModifiers() && event.repeatCount == 0

/** The keys above, for the system's list of shortcuts (MainActivity), in the web's words. */
// @feature:search.open-shortcut
fun keyboardShortcuts(context: Context): KeyboardShortcutGroup = KeyboardShortcutGroup(
    context.getString(R.string.shortcuts_title),
    listOf(
        KeyboardShortcutInfo(context.getString(R.string.shortcut_search), KeyEvent.KEYCODE_SLASH, 0),
        KeyboardShortcutInfo(context.getString(R.string.shortcut_commands), KeyEvent.KEYCODE_K, KeyEvent.META_CTRL_ON),
        KeyboardShortcutInfo(context.getString(R.string.shortcut_move), KeyEvent.KEYCODE_M, 0),
        KeyboardShortcutInfo(context.getString(R.string.shortcut_undo), KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON),
    ),
)
