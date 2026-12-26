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
 * History's Completed at the phone's 412 dp, light and dark, against the recorded images in
 * app/screenshots (`./gradlew :app:recordRoborazziPlayRelease` records them anew).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CompletedScreenshotTest {
    private fun capture(name: String, model: CompletedModel) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                CompletedContent(ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> }, {}, {}, {})
            }
        }
    }

    // @feature:history.completed
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun completedLight() = capture("completed-light", sampleCompleted)

    // @feature:history.completed
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun completedDark() = capture("completed-dark", sampleCompleted)

    // @feature:history.completed
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun wontdoEmptyLight() = capture("completed-wontdo-empty-light", CompletedModel(wontdo = true, hasWontdo = false, days = emptyList(), more = false))
}
