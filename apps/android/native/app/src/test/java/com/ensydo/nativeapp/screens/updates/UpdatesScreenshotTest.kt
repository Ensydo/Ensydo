package com.ensydo.nativeapp.screens.updates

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
 * Updates › For you at the phone's 412 dp, light and dark, against the recorded images in
 * app/screenshots (`./gradlew :app:recordRoborazziPlayRelease` records them anew).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class UpdatesScreenshotTest {
    private fun capture(name: String, model: UpdatesModel) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                UpdatesContent(ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(), UpdatesActions())
            }
        }
    }

    // @feature:updates.for-you
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun updatesLight() = capture("updates-light", sampleUpdates)

    // @feature:updates.for-you
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun updatesDark() = capture("updates-dark", sampleUpdates)

    // @feature:updates.for-you
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun updatesEmptyLight() = capture("updates-empty-light", UpdatesModel(0, false, emptyList(), emptyList(), null, false, emptyList(), true))

    /** German at a bigger font: the lines wrap, the times stay whole. */
    // @feature:updates.for-you
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun germanLarge() = capture("updates-de-large", sampleUpdates)
}
