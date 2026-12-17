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
import com.ensydo.nativeapp.ui.LanguageChoice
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
 * chosen on a light phone (the choice, not the system, decides), against app/screenshots. The
 * whole page (a tall screen) on the Paper and Graphite page colours, with the synced groups, and
 * down to its Notifications and Language & region.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SettingsScreenshotTest {
    private fun capture(
        name: String,
        look: Appearance = Appearance(),
        synced: SettingsModel = SettingsModel(),
        language: LanguageChoice? = null,
        device: DeviceNotify = DeviceNotify(),
    ) =
        captureRoboImage("screenshots/$name.png") {
            EnsydoTheme(look) {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    SettingsContent(look, synced, remember { Chrome() }, {}, language = language, device = device)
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

    // @feature:settings.theme
    @Test
    @Config(qualifiers = "w412dp-h1500dp-xxhdpi")
    fun paperWithTheSyncedGroups() = capture(
        "settings-paper",
        Appearance(lightBackground = "paper"),
        SettingsModel(swipeRight = "delete", showCounts = false, lightBackground = "paper"),
    )

    // @feature:settings.theme
    @Test
    @Config(qualifiers = "w412dp-h1500dp-night-xxhdpi")
    fun graphiteWithTheSyncedGroups() = capture(
        "settings-graphite",
        Appearance(darkBackground = "graphite"),
        SettingsModel(darkBackground = "graphite"),
    )

    // The whole page, to its Notifications and Language & region.
    // @feature:settings.notifications @feature:settings.language
    @Test
    @Config(qualifiers = "w412dp-h2600dp-xxhdpi")
    fun notificationsAndLanguage() =
        capture("settings-notifications", synced = notifySample(), language = LanguageChoice.System, device = DeviceNotify(allowed = true))

    // @feature:settings.notifications @feature:settings.language
    @Test
    @Config(qualifiers = "w412dp-h2600dp-night-xxhdpi")
    fun notificationsAndLanguageDark() =
        capture("settings-notifications-dark", synced = notifySample(), language = LanguageChoice.System, device = DeviceNotify(allowed = true))
}
