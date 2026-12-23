package com.ensydo.nativeapp.ui

import android.view.KeyEvent
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
        val search = groups[0].items.first { it.label == "Search" }
        assertEquals(KeyEvent.KEYCODE_SLASH, search.keycode)
        val settings = groups[0].items.first { it.label == "Open Settings" }
        assertEquals(KeyEvent.KEYCODE_COMMA, settings.keycode)
        assertEquals(KeyEvent.META_CTRL_ON, settings.modifiers)
        // A new drawing's too (Dm6amjU1).
        val draw = groups.flatMap { it.items }.first { it.label == "Drawing" }
        assertEquals('u', draw.baseCharacter)
        assertEquals(KeyEvent.META_SHIFT_ON, draw.modifiers)
        // Every row the system can show is there: one key, with Ctrl or Shift (not Ctrl+K >, 0 1 2 3).
        val showable = KeyMap.overview.sumOf { g -> g.rows.count { r -> r.keys.filterNot { it == "Ctrl" || it == "Shift" }.size == 1 } }
        assertEquals(showable, groups.sumOf { it.items.size })
    }

    // @feature:keys.layout
    @Test
    fun lBAndFOnAPage() {
        assertEquals(KeyAct.ListLayout, act(KeyEvent.KEYCODE_L))
        assertEquals(KeyAct.BoardLayout, act(KeyEvent.KEYCODE_B))
        assertEquals(KeyAct.Filter, act(KeyEvent.KEYCODE_F))
        // With a task open too, as on the web; not where the page has no layout.
        assertEquals(KeyAct.ListLayout, act(KeyEvent.KEYCODE_L, taskOpen = true))
        assertNull(act(KeyEvent.KEYCODE_B, can = { it != KeyAct.BoardLayout }))
    }

    // @feature:keys.task-menu-keys
    @Test
    fun aAndShiftAAndUAreTheOpenTasks() {
        val shift = KeyEvent.META_SHIFT_ON
        for (calendar in listOf(false, true)) {
            assertEquals(KeyAct.Subtask, act(KeyEvent.KEYCODE_A, taskOpen = true, calendar = calendar))
            assertEquals(KeyAct.Draw, act(KeyEvent.KEYCODE_U, shift, taskOpen = true, calendar = calendar))
            assertEquals(KeyAct.Activity, act(KeyEvent.KEYCODE_A, shift, taskOpen = true, calendar = calendar))
        }
        // With no task open, a is only the calendar's.
        assertNull(act(KeyEvent.KEYCODE_A))
        assertNull(act(KeyEvent.KEYCODE_A, shift, calendar = true))
    }

    // @feature:keys.calendar
    @Test
    fun theCalendarTakesItsLettersFirst() {
        val cal = listOf(
            KeyEvent.KEYCODE_D to KeyAct.CalDay, KeyEvent.KEYCODE_W to KeyAct.CalWeek, KeyEvent.KEYCODE_M to KeyAct.CalMonth,
            KeyEvent.KEYCODE_X to KeyAct.CalDays, KeyEvent.KEYCODE_A to KeyAct.CalSchedule,
            KeyEvent.KEYCODE_1 to KeyAct.CalDay, KeyEvent.KEYCODE_2 to KeyAct.CalWeek, KeyEvent.KEYCODE_3 to KeyAct.CalMonth,
            KeyEvent.KEYCODE_4 to KeyAct.CalDays, KeyEvent.KEYCODE_5 to KeyAct.CalSchedule,
            KeyEvent.KEYCODE_P to KeyAct.CalPlan, KeyEvent.KEYCODE_J to KeyAct.CalLater, KeyEvent.KEYCODE_K to KeyAct.CalEarlier,
            KeyEvent.KEYCODE_DPAD_RIGHT to KeyAct.CalLater, KeyEvent.KEYCODE_DPAD_LEFT to KeyAct.CalEarlier,
            KeyEvent.KEYCODE_L to KeyAct.CalLayers, KeyEvent.KEYCODE_T to KeyAct.CalAdd,
        )
        for ((code, want) in cal) assertEquals(want, act(code, calendar = true))
        // M is the month's there; elsewhere (and with a task open) it's Move to.
        assertEquals(KeyAct.Move, act(KeyEvent.KEYCODE_M))
        assertEquals(KeyAct.Move, act(KeyEvent.KEYCODE_M, calendar = true, taskOpen = true))
        // L and T are a page's and a new task's off the calendar.
        assertEquals(KeyAct.ListLayout, act(KeyEvent.KEYCODE_L))
        assertEquals(KeyAct.NewTask, act(KeyEvent.KEYCODE_T))
        // Shift isn't the calendar's.
        assertNull(act(KeyEvent.KEYCODE_D, KeyEvent.META_SHIFT_ON, calendar = true))
    }
}
