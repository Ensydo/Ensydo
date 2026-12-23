package com.ensydo.nativeapp.ui

import android.view.KeyEvent
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The key map (ui/Keys.kt): which key is which, what it does where, and the system's list of them. */
@RunWith(RobolectricTestRunner::class)
class KeysTest {
    private fun key(code: Int, meta: Int = 0, repeat: Int = 0) = KeyEvent(0, 0, KeyEvent.ACTION_DOWN, code, repeat, meta)

    private fun act(code: Int, meta: Int = 0, taskOpen: Boolean = false, calendar: Boolean = false, can: (KeyAct) -> Boolean = { true }) =
        KeyMap.chordOf(key(code, meta))?.let { KeyMap.resolve(it, taskOpen, calendar, can) }

    // @feature:keys.search-palette @feature:search.open-shortcut @feature:views.command-palette
    @Test
    fun slashAndCtrlKSearch() {
        assertEquals(KeyAct.Search, act(KeyEvent.KEYCODE_SLASH))
        assertEquals(KeyAct.Palette, act(KeyEvent.KEYCODE_K, KeyEvent.META_CTRL_ON))
        assertEquals(KeyAct.Palette, act(KeyEvent.KEYCODE_K, KeyEvent.META_META_ON))
        // Ctrl+/ is another app's; Ctrl+Shift+K and Ctrl+Alt+K aren't Ctrl+K.
        assertNull(act(KeyEvent.KEYCODE_SLASH, KeyEvent.META_CTRL_ON))
        assertNull(act(KeyEvent.KEYCODE_K, KeyEvent.META_CTRL_ON or KeyEvent.META_SHIFT_ON))
        assertNull(act(KeyEvent.KEYCODE_K, KeyEvent.META_CTRL_ON or KeyEvent.META_ALT_ON))
        // Held down: once.
        assertNull(KeyMap.chordOf(key(KeyEvent.KEYCODE_SLASH, repeat = 1)))
    }

    // @feature:keys.global @feature:tasks.undo
    @Test
    fun theGlobalKeys() {
        assertEquals(KeyAct.Settings, act(KeyEvent.KEYCODE_COMMA, KeyEvent.META_CTRL_ON))
        assertEquals(KeyAct.Undo, act(KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON))
        assertEquals(KeyAct.Close, act(KeyEvent.KEYCODE_ESCAPE))
        // Ctrl+Shift+Z is redo, not Undo; Ctrl+Y nothing of ours.
        assertNull(act(KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON or KeyEvent.META_SHIFT_ON))
        assertNull(act(KeyEvent.KEYCODE_Y, KeyEvent.META_CTRL_ON))
        // Ctrl+\ (the web's sidebar): the app has none.
        assertNull(act(KeyEvent.KEYCODE_BACKSLASH, KeyEvent.META_CTRL_ON))
    }

    // @feature:keys.shortcuts-dialog
    @Test
    fun questionMarkIsShiftSlash() {
        assertEquals(KeyAct.Help, act(KeyEvent.KEYCODE_SLASH, KeyEvent.META_SHIFT_ON))
        // Alt types nothing of ours (but # and @, which some layouts type with AltGr).
        assertNull(act(KeyEvent.KEYCODE_SLASH, KeyEvent.META_ALT_ON or KeyEvent.META_SHIFT_ON))
    }

    @Test
    fun whatCantBeDoneGoesOn() {
        assertNull(act(KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON, can = { it != KeyAct.Undo }))
    }

    // @feature:keys.shortcuts-dialog
    @Test
    fun theSystemListsTheOverview() {
        val groups = KeyMap.systemGroups(ApplicationProvider.getApplicationContext())
        assertEquals(KeyMap.overview.size, groups.size)
        assertEquals("Anywhere", groups[0].label)
        val search = groups[0].items.first()
        assertEquals("Search", search.label)
        assertEquals(KeyEvent.KEYCODE_SLASH, search.keycode)
        val settings = groups[0].items.first { it.label == "Open Settings" }
        assertEquals(KeyEvent.KEYCODE_COMMA, settings.keycode)
        assertEquals(KeyEvent.META_CTRL_ON, settings.modifiers)
        // Every row the system can show is there (Ctrl+K > isn't one).
        assertTrue(groups.sumOf { it.items.size } >= KeyMap.overview.sumOf { it.rows.size } - 1)
    }
}
