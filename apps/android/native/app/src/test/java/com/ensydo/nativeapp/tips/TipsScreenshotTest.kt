package com.ensydo.nativeapp.tips

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.screens.settings.SettingsContent
import com.ensydo.nativeapp.screens.settings.SettingsModel
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Settings › Help's tip cards in the dark (the light one is SettingsScreenshotTest's `help`), on a 412 dp phone. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TipsScreenshotTest {
    @After
    fun clear() = Tips.clear()

    private fun help(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme(Appearance()) {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                SettingsContent(Appearance(), SettingsModel(), remember { Chrome() }, {}, page = "help", version = "1.42.0")
            }
        }
    }

    // @feature:onboarding.help-tips
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun helpDark() = help("settings-help-dark")

}
