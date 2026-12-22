package com.ensydo.nativeapp.screens.onboarding

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Get started's card and its opened row at the phone's 412 dp, light and dark. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GetStartedScreenshotTest {
    private val model = StartModel(
        steps = listOf(StartStep("task", "done"), StartStep("reminders", "open"), StartStep("date", "open")),
        done = 1, open = 2, hidden = false, begun = true, shown = true, card = "reminders", fresh = emptyList(), dateTask = "a",
    )

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Column(Modifier.background(LocalColors.current.background).padding(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                GetStartedView(model, folded = false, expanded = false, actions = StepActions())
                GetStartedView(model, folded = true, expanded = true, actions = StepActions())
            }
        }
    }

    // @feature:onboarding.get-started
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("get-started-light")

    // @feature:onboarding.get-started
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("get-started-dark")
}
