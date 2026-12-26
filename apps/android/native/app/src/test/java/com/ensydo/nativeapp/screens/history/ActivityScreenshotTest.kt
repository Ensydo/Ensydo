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
 * Activity at the phone's 412 dp, light and dark, against the recorded images in app/screenshots
 * (`./gradlew :app:recordRoborazziPlayRelease` records them anew).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ActivityScreenshotTest {
    private fun capture(name: String, model: ActivityModel) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                ActivityContent(ScreenState.Ready(model), "", remember { Chrome() }, rememberLazyListState(), ActivityActions())
            }
        }
    }

    // @feature:history.activity
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun activityLight() = capture("activity-light", sampleActivity)

    // @feature:history.activity
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun activityDark() = capture("activity-dark", sampleActivity)

    /** Filtered down to nothing: Clear filters, the chosen person on its chip, why nothing shows. */
    // @feature:history.activity
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun activityFilteredLight() = capture(
        "activity-filtered-light",
        sampleActivity.copy(
            people = sampleActivity.people.mapIndexed { i, p -> p.copy(chosen = i == 1) },
            filtering = true,
            cards = emptyList(),
            empty = "filtered",
        ),
    )
}
