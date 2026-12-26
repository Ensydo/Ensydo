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
 * History's Drafts at the phone's 412 dp, light and dark, against the recorded images in
 * app/screenshots (`./gradlew :app:recordRoborazziPlayRelease` records them anew).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DraftsScreenshotTest {
    private fun capture(name: String, model: DraftsModel) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                DraftsContent(ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(), { _, _ -> }, {})
            }
        }
    }

    // @feature:history.drafts
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun draftsLight() = capture("drafts-light", sampleDrafts)

    // @feature:history.drafts
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun draftsDark() = capture("drafts-dark", sampleDrafts)
}
