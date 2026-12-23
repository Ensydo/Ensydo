package com.ensydo.nativeapp.ui

import android.view.KeyEvent
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** `/` and Ctrl+K on a hardware keyboard open search (the web's), and the system's shortcut list names them. */
@RunWith(RobolectricTestRunner::class)
class SearchKeyTest {
    private fun key(code: Int, meta: Int, repeat: Int = 0) = KeyEvent(0, 0, KeyEvent.ACTION_DOWN, code, repeat, meta)

    // @feature:search.open-shortcut
    @Test
    fun slashAndCtrlKSearch() {
        assertTrue(isSearchKey(KeyEvent.KEYCODE_SLASH, key(KeyEvent.KEYCODE_SLASH, 0)))
        assertTrue(isPaletteKey(KeyEvent.KEYCODE_K, key(KeyEvent.KEYCODE_K, KeyEvent.META_CTRL_ON)))
        // Shift+/ is "?", Ctrl+/ another app's; held down: once.
        assertFalse(isSearchKey(KeyEvent.KEYCODE_SLASH, key(KeyEvent.KEYCODE_SLASH, KeyEvent.META_SHIFT_ON)))
        assertFalse(isSearchKey(KeyEvent.KEYCODE_SLASH, key(KeyEvent.KEYCODE_SLASH, KeyEvent.META_CTRL_ON)))
        assertFalse(isSearchKey(KeyEvent.KEYCODE_SLASH, key(KeyEvent.KEYCODE_SLASH, 0, repeat = 1)))
    }

    // @feature:search.open-shortcut
    @Test
    fun theSystemListsTheKeys() {
        val group = keyboardShortcuts(ApplicationProvider.getApplicationContext())
        assertEquals("Keyboard shortcuts", group.label)
        assertEquals(
            listOf(KeyEvent.KEYCODE_SLASH, KeyEvent.KEYCODE_K, KeyEvent.KEYCODE_M, KeyEvent.KEYCODE_Z),
            group.items.map { it.keycode },
        )
        assertEquals("Search", group.items[0].label)
    }
}
