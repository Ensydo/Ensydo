package com.ensydo.nativeapp.notes

import android.view.KeyEvent as NativeKeyEvent
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.text.TextRange
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Which keys by a picture go to the core (an arrow onto it or on it, a copy or a cut of it) and which stay the field's. */
@RunWith(RobolectricTestRunner::class)
class NotesPictureKeyTest {
    private val text = "a\uFFFCb"

    private fun key(code: Int, meta: Int = 0) = KeyEvent(NativeKeyEvent(0, 0, NativeKeyEvent.ACTION_DOWN, code, 0, meta))
    private val right = key(NativeKeyEvent.KEYCODE_DPAD_RIGHT)
    private val left = key(NativeKeyEvent.KEYCODE_DPAD_LEFT)

    // @feature:tasks.description
    @Test
    fun anArrowOntoAPictureNextToTheCaretGoesToTheCore() {
        assertEquals(CellKey.Edit(EditOp.Arrow(CellDir.Right, 1)), pictureKey(right, false, text, TextRange(1)))
        assertEquals(CellKey.Edit(EditOp.Arrow(CellDir.Left, 2)), pictureKey(left, false, text, TextRange(2)))
    }

    // @feature:tasks.description
    @Test
    fun anArrowAwayFromAPictureStaysTheFields() {
        assertNull(pictureKey(right, false, text, TextRange(0)))
        assertNull(pictureKey(left, false, text, TextRange(1)))
        assertNull(pictureKey(right, false, "plain", TextRange(2)))
        // Text selected, Shift (the field extends its selection) or Ctrl (by words): the field's.
        assertNull(pictureKey(right, false, text, TextRange(0, 1)))
        assertNull(pictureKey(key(NativeKeyEvent.KEYCODE_DPAD_RIGHT, NativeKeyEvent.META_SHIFT_ON or NativeKeyEvent.META_SHIFT_LEFT_ON), false, text, TextRange(1)))
        assertNull(pictureKey(key(NativeKeyEvent.KEYCODE_DPAD_RIGHT, NativeKeyEvent.META_CTRL_ON or NativeKeyEvent.META_CTRL_LEFT_ON), false, text, TextRange(1)))
        assertNull(pictureKey(key(NativeKeyEvent.KEYCODE_DPAD_UP), false, text, TextRange(1)))
    }

    // @feature:tasks.description
    @Test
    fun onAPictureSelectedAsANodeArrowsCopyAndCutAreTheCores() {
        val on = TextRange(1, 2)
        assertEquals(CellKey.Edit(EditOp.Arrow(CellDir.Left, 2)), pictureKey(left, true, text, on))
        assertEquals(CellKey.Edit(EditOp.Arrow(CellDir.Right, 2)), pictureKey(right, true, text, on))
        val ctrl = NativeKeyEvent.META_CTRL_ON or NativeKeyEvent.META_CTRL_LEFT_ON
        assertEquals(CellKey.Copy, pictureKey(key(NativeKeyEvent.KEYCODE_C, ctrl), true, text, on))
        assertEquals(CellKey.Cut, pictureKey(key(NativeKeyEvent.KEYCODE_X, ctrl), true, text, on))
        // Backspace, Delete and a paste replace the field's selection, the picture: the field's.
        assertNull(pictureKey(key(NativeKeyEvent.KEYCODE_DEL), true, text, on))
        assertNull(pictureKey(key(NativeKeyEvent.KEYCODE_V, ctrl), true, text, on))
        // Ctrl+C without one is the field's own copy.
        assertNull(pictureKey(key(NativeKeyEvent.KEYCODE_C, ctrl), false, text, TextRange(1, 2)))
    }
}
