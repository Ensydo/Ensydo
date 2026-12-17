package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.down
import androidx.compose.ui.test.moveBy
import androidx.compose.ui.geometry.Offset
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.RowSwipe
import com.ensydo.nativeapp.screens.settings.SettingsModel
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.robolectric.annotation.Config

/** A row held mid-swipe: the green "Mark as done" layer at 60 % (not yet armed) and at 100 % (armed). */
class SwipeScreenshotTest : NotesComposeTest() {
    private fun capture(name: String, dx: Float) {
        val a = TaskRow("a", "Call the dentist", false, "inbox")
        val b = TaskRow("b", "Water the plants", false, "inbox")
        rule.setContent {
            EnsydoTheme {
                val ui = remember { Chrome() }
                // The core's default swipes (Settings › Gestures untouched).
                val synced = SettingsModel(swipes = mapOf("task" to RowSwipe("complete", "select")))
                CompositionLocalProvider(LocalSynced provides synced) {
                    Box(Modifier.fillMaxSize().background(LocalColors.current.background).testTag("stage")) {
                        Column {
                            for (t in listOf(a, b)) {
                                SwipeRow(t, ui, { _, _ -> }) { TaskRow(t, ui, onOpen = {}, onCheck = { _, _ -> }) }
                            }
                        }
                    }
                }
            }
        }
        rule.onNodeWithTag("task-a").performTouchInput {
            down(Offset(200f, 20f))
            moveBy(Offset(dx / 2f, 0f))
            moveBy(Offset(dx / 2f, 0f))
        }
        rule.waitForIdle()
        rule.onNodeWithTag("stage").captureRoboImage("screenshots/$name.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h300dp-xxhdpi")
    fun swiping() = capture("swipe-row-light", 200f)

    @Test
    @Config(qualifiers = "w412dp-h300dp-night-xxhdpi")
    fun armed() = capture("swipe-row-armed-dark", 500f)
}
