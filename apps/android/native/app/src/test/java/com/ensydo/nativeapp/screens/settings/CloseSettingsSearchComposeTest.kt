package com.ensydo.nativeapp.screens.settings

import android.content.res.Configuration
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.WindowInfo
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.IntSize
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** Settings' search closed by closing the keyboard, and when that doesn't (the app's search: CloseSearchComposeTest). */
@Config(qualifiers = "w412dp-h700dp-xxhdpi")
class CloseSettingsSearchComposeTest : NotesComposeTest() {
    private var keys by mutableStateOf(false)
    private val window = object : WindowInfo {
        override var isWindowFocused by mutableStateOf(true)
        override var containerSize by mutableStateOf(IntSize(1236, 2100))
    }
    private lateinit var view: View

    /** Settings with its search just opened, the keyboard up. */
    private fun searching() {
        rule.setContent {
            val config = Configuration(LocalConfiguration.current)
            config.hardKeyboardHidden = if (keys) Configuration.HARDKEYBOARDHIDDEN_NO else Configuration.HARDKEYBOARDHIDDEN_YES
            CompositionLocalProvider(LocalConfiguration provides config, LocalWindowInfo provides window) {
                EnsydoTheme {
                    view = LocalView.current
                    SettingsHome(SearchCore(), sectionsSample(), remember { Chrome() }) { _, _ -> }
                }
            }
        }
        rule.onNodeWithTag("page-search").performClick()
        keyboard(900)
    }

    private fun keyboard(px: Int) {
        rule.runOnUiThread {
            val ime = WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, px)).setVisible(WindowInsetsCompat.Type.ime(), px > 0).build()
            ViewCompat.dispatchApplyWindowInsets(view, ime)
        }
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
    }

    private fun open() = count("settings-search") == 1

    // @feature:settings.sections-nav
    @Test
    fun theKeyboardClosedWithNothingTypedClosesIt() {
        searching()
        assertEquals(true, open())
        keyboard(0)
        assertEquals(false, open())
        assertEquals(1, count("page-search"))
        // And again, opened once more.
        rule.onNodeWithTag("page-search").performClick()
        keyboard(900)
        assertEquals(true, open())
        keyboard(0)
        assertEquals(false, open())
    }

    // @feature:settings.sections-nav
    @Test
    fun withWordsTypedItStays() {
        searching()
        rule.onNodeWithTag("settings-search").performTextInput("qwxz")
        keyboard(0)
        assertEquals(true, open())
        await { count("settings-search-none") == 1 }
    }

    // @feature:settings.sections-nav
    @Test
    fun searchOnTheKeyboardOnlyPutsItAway() {
        searching()
        rule.onNodeWithTag("settings-search").performImeAction()
        keyboard(0)
        assertEquals(true, open())
    }

    // @feature:settings.sections-nav
    @Test
    fun aDialogOrAnotherAppThatTakesTheKeyboardDoesNot() {
        searching()
        window.isWindowFocused = false
        keyboard(0)
        window.isWindowFocused = true
        rule.mainClock.advanceTimeBy(2_000)
        assertEquals(true, open())
    }

    // @feature:settings.sections-nav
    @Test
    fun aTurnThatTakesTheKeyboardDoesNot() {
        searching()
        window.containerSize = IntSize(2100, 1236)
        rule.waitForIdle()
        keyboard(0)
        assertEquals(true, open())
    }

    // @feature:settings.sections-nav
    @Test
    fun withKeysOfItsOwnTheScreensKeyboardMayGo() {
        keys = true
        searching()
        keyboard(0)
        assertEquals(true, open())
    }

    // @feature:settings.sections-nav
    @Test
    fun scrollingThePageClosesNothing() {
        searching()
        rule.onNode(hasScrollToNodeAction()).performTouchInput { swipeUp() }
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        assertEquals(true, open())
    }

    // @feature:settings.sections-nav
    @Test
    fun aPenThatWritesKeepsItAndOneThatTappedDoesNot() {
        searching()
        pen(MotionEvent.ACTION_DOWN)
        keyboard(0)
        pen(MotionEvent.ACTION_UP)
        assertEquals(true, open())
        keyboard(900)
        keyboard(0)
        assertEquals(false, open())
    }

    private val penDown = SystemClock.uptimeMillis()

    private fun pen(action: Int) {
        val at = rule.onNodeWithTag("settings-search").fetchSemanticsNode().boundsInRoot.center
        val tip = MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_STYLUS }
        val where = MotionEvent.PointerCoords().apply { x = at.x; y = at.y; pressure = 1f }
        rule.runOnUiThread {
            view.dispatchTouchEvent(MotionEvent.obtain(penDown, penDown + 50, action, 1, arrayOf(tip), arrayOf(where), 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_STYLUS, 0))
        }
        rule.waitForIdle()
    }
}
