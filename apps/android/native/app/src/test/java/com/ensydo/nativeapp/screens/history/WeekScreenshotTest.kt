package com.ensydo.nativeapp.screens.history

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
 * Your week at the phone's 412 dp, light and dark, and in German at the largest text, against the
 * recorded images in app/screenshots (`./gradlew :app:recordRoborazziPlayRelease` records them anew).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class WeekScreenshotTest {
    private fun capture(name: String, model: WeekModel) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                WeekContent(ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> }, { _, _ -> }, {})
            }
        }
    }

    // @feature:history.week
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun weekLight() = capture("week-light", sampleWeek)

    // @feature:history.week
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun weekDark() = capture("week-dark", sampleWeek)

    // @feature:history.week
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi", fontScale = 2f)
    fun weekGermanLargeText() = capture("week-german-large", sampleWeek)
}
