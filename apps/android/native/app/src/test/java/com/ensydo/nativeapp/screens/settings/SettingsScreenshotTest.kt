package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DensityChoice
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.TextSizeChoice
import com.ensydo.nativeapp.ui.ThemeChoice
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Settings › Appearance at the phone's 412 dp, light and dark, and with Dark and Extra large
 * chosen on a light phone (the choice, not the system, decides), against app/screenshots.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SettingsScreenshotTest {
    private fun capture(name: String, look: Appearance = Appearance()) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme(look) {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                SettingsContent(look, remember { Chrome() }, onChange = {})
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("settings-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("settings-dark")

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun darkChosenWithExtraLargeText() =
        capture("settings-dark-xlarge", Appearance(ThemeChoice.DARK, DensityChoice.Roomy, TextSizeChoice.XLarge))
}
