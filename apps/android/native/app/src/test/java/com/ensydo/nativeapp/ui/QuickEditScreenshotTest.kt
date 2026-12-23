package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Quick edit while a task is dragged: the pill, lit under the finger, and open with Urgent under
 * it, its When already Today and its list the Inbox.
 */
// @feature:tasks.quick-edit
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class QuickEditScreenshotTest {
    private val model = QuickEditModel(
        groups = listOf(
            QuickGroup("when", listOf(QuickOption("today", null, true), QuickOption("tomorrow", null, false), QuickOption("week", null, false), QuickOption("nodate", null, false))),
            QuickGroup("priority", listOf(QuickOption("p3", null, false), QuickOption("p2", null, false), QuickOption("p1", null, true), QuickOption("p0", null, false))),
            QuickGroup("move", listOf(QuickOption("l:inbox", "Inbox", true), QuickOption("l:home", "Home", false), QuickOption("l:work", "Work", false), QuickOption("l:x", "", false))),
        ),
    )

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Column(
                Modifier.fillMaxWidth().background(LocalColors.current.background).padding(vertical = 24.dp),
                verticalArrangement = Arrangement.spacedBy(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                QuickEditSurface(QuickDrop.State.Off, model, null, 380.dp)
                QuickEditSurface(QuickDrop.State.Hover, model, null, 380.dp)
                QuickEditSurface(QuickDrop.State.Open, model, "p3", 380.dp)
                QuickEditSurface(QuickDrop.State.Open, model, "today", 380.dp)
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h1000dp-xxhdpi")
    fun light() = capture("quick-edit-light")

    @Test
    @Config(qualifiers = "w412dp-h1000dp-night-xxhdpi")
    fun dark() = capture("quick-edit-dark")
}
