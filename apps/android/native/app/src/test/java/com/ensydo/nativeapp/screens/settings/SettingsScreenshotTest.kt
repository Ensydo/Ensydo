package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.push.Distributor
import com.ensydo.nativeapp.push.WakeState
import com.ensydo.nativeapp.reminders.DeviceHealth
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DensityChoice
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LanguageChoice
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.TextSizeChoice
import com.ensydo.nativeapp.ui.ThemeChoice
import com.ensydo.nativeapp.ui.account.Telemetry
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Settings › Appearance at the phone's 412 dp, light and dark, and with Dark and Extra large
 * chosen on a light phone (the choice, not the system, decides), against app/screenshots. The
 * whole page (a tall screen) on the Paper and Graphite page colours, with the synced groups; its
 * Notifications, Language & region with the formats, and Your data's Delete everything.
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
        page: String = "appearance",
        noAccount: Boolean = false,
        linkTitles: Boolean? = null,
    ) =
        captureRoboImage("screenshots/$name.png") {
            EnsydoTheme(look) {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    CompositionLocalProvider(LocalNoAccount provides noAccount) {
                        SettingsContent(look, synced, remember { Chrome() }, {}, language = language, device = device, page = page, version = "1.42.0", linkTitles = linkTitles)
                    }
                }
            }
        }

    /** Allowed, and On this phone with battery optimisation on (its Fix). */
    private val healthSample = DeviceNotify(
        allowed = true,
        health = DeviceHealth(notifications = true, exactAlarms = true, unrestricted = false, keptIfUnused = true, restricted = false, next = null),
    )

    private fun home(name: String, noAccount: Boolean = false) =
        captureRoboImage("screenshots/$name.png") {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    CompositionLocalProvider(LocalNoAccount provides noAccount) {
                        SettingsHome(SearchCore(), sectionsSample(), remember { Chrome() }, mapOf("general" to "Deutsch"), onStartSync = {}) { _, _ -> }
                    }
                }
            }
        }

    // The list of sections, as the web's phone shows it.
    // @feature:settings.sections-nav
    @Test
    @Config(qualifiers = "w412dp-h1500dp-xxhdpi")
    fun sections() = home("settings-sections")

    // @feature:settings.sections-nav
    @Test
    @Config(qualifiers = "w412dp-h1500dp-night-xxhdpi")
    fun sectionsDark() = home("settings-sections-dark")

    // A profile on this device only: Privacy, not Privacy & security (sections.ts' `app.local`).
    // @feature:onboarding.local-mode
    @Test
    @Config(qualifiers = "w412dp-h1500dp-xxhdpi")
    fun sectionsLocal() = home("settings-sections-local", noAccount = true)

    // Its Privacy page: no account, and that nothing is reported.
    // @feature:onboarding.local-mode
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun privacyLocalDark() = capture("settings-privacy-local-dark", page = "privacy", noAccount = true)

    // @feature:settings.privacy-security
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun privacySwitches() = captureRoboImage("screenshots/settings-privacy-switches.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                PrivacySwitches(Telemetry(available = true, on = false, usageStats = true), false, {}, SettingsModel(), { _, _ -> }, usage = true)
            }
        }
    }

    // @feature:settings.about @feature:settings.get-apps
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun about() = capture("settings-about", page = "about")

    // @feature:settings.about
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun aboutDark() = capture("settings-about-dark", page = "about")

    // @feature:settings.help @feature:settings.tips-reset
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun help() = capture("settings-help", page = "help")

    // @feature:settings.licenses
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun licenses() = captureRoboImage("screenshots/settings-licenses.png") {
        EnsydoTheme { Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { LicensesContent(licensesSample(), remember { Chrome() }) {} } }
    }

    // @feature:settings.licenses
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun licensesDark() = captureRoboImage("screenshots/settings-licenses-dark.png") {
        EnsydoTheme { Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { LicensesContent(licensesSample(), remember { Chrome() }) {} } }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("settings-light")

    // Privacy's Titles for links on this phone: on by default, its note says what the phone does.
    // @feature:tasks.link-titles
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun linkTitles() = capture("settings-privacy-link-titles", page = "privacy", linkTitles = true)

    // @feature:tasks.link-titles
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun linkTitlesDark() = capture("settings-privacy-link-titles-dark", page = "privacy", linkTitles = true)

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

    // The whole page, to its Notifications (On this phone with a check to fix) and Language & region.
    // @feature:settings.notifications @feature:settings.language @feature:reminders.device-health
    @Test
    @Config(qualifiers = "w412dp-h2600dp-xxhdpi")
    fun notificationsAndLanguage() =
        capture("settings-notifications", synced = notifySample(), language = LanguageChoice.System, device = healthSample, page = "notifications")

    // @feature:settings.notifications @feature:settings.language @feature:reminders.device-health
    @Test
    @Config(qualifiers = "w412dp-h2600dp-night-xxhdpi")
    fun notificationsAndLanguageDark() =
        capture("settings-notifications-dark", synced = notifySample(), language = LanguageChoice.System, device = healthSample, page = "notifications")

    /** On this phone with instant updates through ntfy, one of two distributors (no last wake: its time would follow the machine's zone). */
    private val pushSample = healthSample.copy(
        wake = WakeState(
            transport = "unifiedpush",
            distributor = Distributor("io.heckel.ntfy", "ntfy"),
            endpoint = "https://push.example/up/1",
            p256dh = "k",
            auth = "a",
            choice = "io.heckel.ntfy",
            distributors = listOf(Distributor("io.heckel.ntfy", "ntfy"), Distributor("org.unifiedpush.distributor.sunup", "Sunup")),
        ),
    )

    // How updates from other devices arrive, and the choice of it, in On this phone.
    // @feature:reminders.push-choice
    @Test
    @Config(qualifiers = "w412dp-h2600dp-xxhdpi")
    fun notificationsPush() = capture("settings-notifications-push", synced = notifySample(), device = pushSample, page = "notifications")

    // @feature:reminders.push-choice
    @Test
    @Config(qualifiers = "w412dp-h2600dp-night-xxhdpi")
    fun notificationsPushDark() = capture("settings-notifications-push-dark", synced = notifySample(), device = pushSample, page = "notifications")

    // The language, then the synced formats.
    // @feature:settings.language @feature:settings.formats
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun language() = capture("settings-general", language = LanguageChoice.System, page = "general")

    // @feature:settings.formats
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun formatsDark() =
        capture("settings-general-dark", synced = SettingsModel(timeFormat = "12", dateFormat = "ymd", weekStart = "mon"), language = LanguageChoice.System, page = "general")

    // @feature:settings.local-delete
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun data() = capture("settings-data", page = "data")

    // @feature:settings.local-delete
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dataDark() = capture("settings-data-dark", page = "data")

    // Long names and values at a large text size: a name wraps, a value that doesn't fit goes under it.
    // @feature:settings.sections-nav
    @Test
    @Config(qualifiers = "de-w412dp-h1500dp-xxhdpi", fontScale = 1.5f)
    fun sectionsGermanLargeText() = home("settings-sections-de-large")

    // @feature:settings.swipe-actions @feature:settings.text-size
    @Test
    @Config(qualifiers = "de-w412dp-h1800dp-xxhdpi", fontScale = 1.5f)
    fun appearanceGermanLargeText() = capture("settings-de-large", synced = SettingsModel(swipeRight = "delete"))

    // @feature:settings.notifications
    @Test
    @Config(qualifiers = "de-w412dp-h2600dp-xxhdpi", fontScale = 1.5f)
    fun notificationsGermanLargeText() = capture("settings-notifications-de-large", synced = notifySample(), device = healthSample, page = "notifications")
}
