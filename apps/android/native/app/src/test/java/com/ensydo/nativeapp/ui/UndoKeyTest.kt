package com.ensydo.nativeapp.ui

import android.view.KeyEvent
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Ctrl+Z on a hardware keyboard undoes the last change (the web's Ctrl+Z / ⌘Z); other keys don't. */
@RunWith(RobolectricTestRunner::class)
class UndoKeyTest {
    private fun key(code: Int, meta: Int, repeat: Int = 0) = KeyEvent(0, 0, KeyEvent.ACTION_DOWN, code, repeat, meta)

    // @feature:tasks.undo
    @Test
    fun ctrlZUndoes() {
        assertTrue(isUndoKey(KeyEvent.KEYCODE_Z, key(KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON)))
        assertTrue(isUndoKey(KeyEvent.KEYCODE_Z, key(KeyEvent.KEYCODE_Z, KeyEvent.META_META_ON)))
    }

    @Test
    fun otherKeysDont() {
        assertFalse(isUndoKey(KeyEvent.KEYCODE_Z, key(KeyEvent.KEYCODE_Z, 0)))
        // Ctrl+Shift+Z is redo, not Undo.
        assertFalse(isUndoKey(KeyEvent.KEYCODE_Z, key(KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON or KeyEvent.META_SHIFT_ON)))
        assertFalse(isUndoKey(KeyEvent.KEYCODE_Y, key(KeyEvent.KEYCODE_Y, KeyEvent.META_CTRL_ON)))
        // Held down: once.
        assertFalse(isUndoKey(KeyEvent.KEYCODE_Z, key(KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON, repeat = 1)))
    }
}
