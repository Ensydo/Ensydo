package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The When picker's pages, light and dark at 412 dp. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class WhenScreenshotTest {
    private fun capture(name: String, page: WhenPage, card: String = sampleCard) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            val model = WhenModel.parse(JSONObject(card))
            Box(Modifier.fillMaxSize().background(c.background), contentAlignment = Alignment.BottomCenter) {
                WhenContent(model, page, {}, {}, Modifier.background(c.popover), other = { _, _, _ -> null })
            }
        }
    }

    /** At font size 1.5 the set tiles grow with their two lines instead of cutting them. */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun largeText() = capture("when-large-text-light", WhenPage.Main)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("when-light", WhenPage.Main)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("when-dark", WhenPage.Main)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun deadline() = capture("when-deadline-light", WhenPage.Deadline)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun time() = capture("when-time-light", WhenPage.Time)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun repeat() = capture("when-repeat-light", WhenPage.CustomRepeat, repeatCard)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun repeatDark() = capture("when-repeat-dark", WhenPage.CustomRepeat, repeatCard)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun repeatTile() = capture("when-repeats-light", WhenPage.Repeat, repeatCard)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun reminders() = capture("when-reminders-light", WhenPage.Reminders, reminderCard)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun remindersDark() = capture("when-reminders-dark", WhenPage.Reminders, reminderCard)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun askUntilDone() = capture("when-ask-until-done-light", WhenPage.Reminders, asking(10))

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun askUntilDoneLargeText() = capture("when-ask-until-done-large-text-dark", WhenPage.Reminders, asking(null))

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun askEvery() = capture("when-ask-every-light", WhenPage.AskEvery, asking(10))

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun deadlineReminders() = capture("when-deadline-reminders-light", WhenPage.DeadlineReminders, reminderCard)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun reminderTiles() = capture("when-reminder-tile-light", WhenPage.Main, reminderCard)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun duration() = capture("when-duration-light", WhenPage.Duration, lastingCard)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun durationDays() = capture("when-duration-days-dark", WhenPage.Duration, daysCard)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun durationTile() = capture("when-duration-tile-light", WhenPage.Main, lastingCard)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun durationLargeText() = capture("when-duration-large-text-light", WhenPage.Duration, daysCard)
}
