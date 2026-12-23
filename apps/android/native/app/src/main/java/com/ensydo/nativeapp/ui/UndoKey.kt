package com.ensydo.nativeapp.ui

import android.view.KeyEvent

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
