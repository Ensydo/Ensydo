package com.ensydo.nativeapp.screens.settings

import android.graphics.drawable.RippleDrawable
import android.view.View
import android.view.ViewGroup
import androidx.core.view.children
import androidx.compose.ui.platform.LocalView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.ActionItem
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.SettingsFrame
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.WordRow
import org.junit.Assert.assertEquals
import org.junit.Test

/** Settings' rows are the buttons (B5TGSvA3): tapped anywhere across, finger-tall, and they ripple there only. */
class SettingsRowsComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()
    private lateinit var view: View

    @Composable
    private fun Rows() = Column(Modifier.fillMaxWidth().background(LocalColors.current.item)) {
        view = LocalView.current
        ActionItem("Send a test", "act") { taps += "act" }
        WordRow("Log out", "word", onClick = { taps += "word" }) { Txt("Chrome on Windows", Type.row, LocalColors.current.foreground) }
        ActionItem("Not now", "off", enabled = false) { taps += "off" }
    }

    // @feature:settings.sections-nav
    @Test
    fun a_row_is_tapped_anywhere_across_it() {
        rule.setContent { EnsydoTheme { SettingsFrame { Rows() } } }
        for (tag in listOf("act", "word", "off")) {
            rule.onNodeWithTag(tag).assertHeightIsAtLeast(48.dp).performTouchInput {
                down(Offset(4f, 4f))
                up()
            }
            rule.onNodeWithTag(tag).performTouchInput {
                advanceEventTime(1000)
                down(Offset(width - 4f, height - 4f))
                up()
            }
        }
        rule.waitForIdle()
        assertEquals(listOf("act", "act", "word", "word"), taps)
    }

    /** The system's ripple while a finger is on a row (the graphics card draws it, so a test's picture can't show it). */
    private fun ripples(): Boolean {
        fun there(v: View): Boolean = v is ViewGroup && v.children.any { it.background is RippleDrawable || there(it) }
        rule.waitForIdle()
        assertEquals("before the press", false, there(view.rootView))
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("act").performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(500)
        return there(view.rootView)
    }

    // @feature:settings.sections-nav
    @Test
    fun a_press_ripples_in_settings() {
        rule.setContent { EnsydoTheme { SettingsFrame { Rows() } } }
        assertEquals(true, ripples())
    }

    // @feature:settings.sections-nav
    @Test
    fun and_nowhere_else() {
        rule.setContent { EnsydoTheme { Rows() } }
        assertEquals(false, ripples())
    }
}
