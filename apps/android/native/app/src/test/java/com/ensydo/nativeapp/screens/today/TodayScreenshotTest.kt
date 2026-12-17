package com.ensydo.nativeapp.screens.today

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Today at the phone's 412 dp, light and dark, against the recorded images in app/screenshots
 * (`./gradlew :app:recordRoborazziRelease` records them anew after a change on purpose).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TodayScreenshotTest {
    private fun capture(name: String, model: TodayModel = sampleToday) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                TodayContent(ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> })
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("today-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("today-dark")

    // The routines due today above Today's tasks, each with its list's name.
    // @feature:habits.today-strip
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun routinesLight() = capture("today-routines-light", sampleTodayWithRoutines)

    // @feature:habits.today-strip
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun routinesDark() = capture("today-routines-dark", sampleTodayWithRoutines)
}
