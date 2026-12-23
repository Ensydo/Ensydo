package com.ensydo.nativeapp.ui

import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

/**
 * The hardware keyboard's shortcuts in the app's window (ui/KeyShortcuts.kt): a key goes to what
 * has the focus first, as MainActivity hands it on (the window, then [KeyRouter]), so a field being
 * typed in keeps its letters.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KeyShortcutsTest {
    private val compose = createAndroidComposeRule<ComponentActivity>()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private val router = KeyRouter()
    private val ui = Chrome()
    private val calls = mutableListOf<String>()
    private var undoable = true
    private var closed = 0

    private val app = object : KeyApp {
        override fun settings() {
            calls += "settings"
        }

        override fun undo(): Boolean = undoable.also { if (it) calls += "undo" }

        override fun move() {
            calls += "move"
        }
    }

    private val layouts = mutableListOf<String>()
    private val calendar = object : CalendarKeys {
        override fun can(act: KeyAct) = act != KeyAct.CalSchedule
        override fun run(act: KeyAct) {
            calls += act.name
        }
    }

    private fun show(backOpen: Boolean = false, layout: Boolean = false, onCalendar: Boolean = false) = compose.setContent {
        CompositionLocalProvider(LocalKeyRouter provides router) {
            EnsydoTheme {
                var text by remember { mutableStateOf("") }
                BasicTextField(text, { text = it }, Modifier.testTag("field"))
                BackHandler(enabled = backOpen) { closed++ }
                if (layout) LayoutKeys(ui) { layouts += it }
                if (onCalendar) CalendarKeysOn(ui.keys, calendar)
                KeyShortcuts(ui, app)
            }
        }
    }

    /** A key as the activity gets it: the window's views first, then (not taken) its onKeyDown. */
    private fun press(code: Int, meta: Int = 0): Boolean {
        var done = false
        compose.runOnUiThread {
            val down = KeyEvent(0, 0, KeyEvent.ACTION_DOWN, code, 0, meta)
            val up = KeyEvent(0, 0, KeyEvent.ACTION_UP, code, 0, meta)
            val window = compose.activity.window
            done = window.superDispatchKeyEvent(down) || router.onKeyDown(down)
            window.superDispatchKeyEvent(up)
        }
        compose.waitForIdle()
        return done
    }

    // @feature:keys.search-palette
    @Test
    fun slashAndCtrlKLiftSearch() {
        show()
        assertTrue(press(KeyEvent.KEYCODE_SLASH))
        assertTrue(ui.searchLifted)
        ui.searchLifted = false
        assertTrue(press(KeyEvent.KEYCODE_K, KeyEvent.META_CTRL_ON))
        assertTrue(ui.searchLifted)
    }

    // @feature:keys.global
    @Test
    fun ctrlCommaSettingsAndCtrlZUndo() {
        show()
        assertTrue(press(KeyEvent.KEYCODE_COMMA, KeyEvent.META_CTRL_ON))
        assertTrue(press(KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON))
        assertEquals(listOf("settings", "undo"), calls)
        // Nothing to undo: Ctrl+Z goes on.
        undoable = false
        assertFalse(press(KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON))
    }

    // @feature:keys.global
    @Test
    fun escClosesWhatsOpenAndNothingElse() {
        show(backOpen = true)
        assertTrue(press(KeyEvent.KEYCODE_ESCAPE))
        assertEquals(1, closed)
    }

    // @feature:keys.global
    @Test
    fun escWithNothingOpenDoesntLeave() {
        show()
        // Taken (so it isn't the system's Back, which would leave the app), and nothing happens.
        assertTrue(press(KeyEvent.KEYCODE_ESCAPE))
        assertFalse(compose.activity.isFinishing)
    }

    // @feature:keys.shortcuts-dialog
    @Test
    fun questionMarkShowsTheOverview() {
        show()
        assertTrue(press(KeyEvent.KEYCODE_SLASH, KeyEvent.META_SHIFT_ON))
        compose.onNodeWithTag("shortcuts").assertExists()
        compose.onNodeWithText("Keyboard shortcuts").assertIsDisplayed()
        // Each row is read out as its words and its keys.
        compose.onNodeWithContentDescription("Open Settings: Ctrl ,").assertExists()
    }

    // @feature:keys.global @feature:keys.search-palette
    @Test
    fun aFieldBeingTypedInKeepsItsKeys() {
        show()
        compose.onNodeWithTag("field").performClick()
        compose.waitForIdle()
        // `/`, `?` and m are typed, not shortcuts.
        assertTrue(press(KeyEvent.KEYCODE_SLASH))
        assertTrue(press(KeyEvent.KEYCODE_SLASH, KeyEvent.META_SHIFT_ON))
        assertTrue(press(KeyEvent.KEYCODE_M))
        assertFalse(ui.searchLifted)
        assertEquals(emptyList<String>(), calls)
        compose.onNodeWithText("/?m").assertExists()
        compose.onNodeWithTag("shortcuts").assertDoesNotExist()
    }

    // @feature:keys.layout
    @Test
    fun lAndBChooseThePagesLayoutAndFItsFilter() {
        var filtered = 0
        ui.pageFilter = { filtered++ }
        show(layout = true)
        assertTrue(press(KeyEvent.KEYCODE_B))
        assertTrue(press(KeyEvent.KEYCODE_L))
        assertTrue(press(KeyEvent.KEYCODE_F))
        assertEquals(listOf("board", "list"), layouts)
        assertEquals(1, filtered)
    }

    // @feature:keys.layout
    @Test
    fun noLayoutNoFilterTheKeysGoOn() {
        show()
        assertFalse(press(KeyEvent.KEYCODE_L))
        assertFalse(press(KeyEvent.KEYCODE_F))
    }

    // @feature:keys.calendar
    @Test
    fun theCalendarsKeysWhileItShows() {
        show(onCalendar = true)
        assertTrue(press(KeyEvent.KEYCODE_W))
        assertTrue(press(KeyEvent.KEYCODE_3))
        assertTrue(press(KeyEvent.KEYCODE_P))
        assertTrue(press(KeyEvent.KEYCODE_J))
        // A view its host's switch doesn't offer: not taken.
        assertFalse(press(KeyEvent.KEYCODE_A))
        assertEquals(listOf("CalWeek", "CalMonth", "CalPlan", "CalLater"), calls)
    }
}
