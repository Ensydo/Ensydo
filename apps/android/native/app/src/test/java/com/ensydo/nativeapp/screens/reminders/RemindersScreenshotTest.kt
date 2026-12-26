package com.ensydo.nativeapp.screens.reminders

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
 * The Reminders tool at the phone's 412 dp, light and dark, against the recorded images in
 * app/screenshots (`./gradlew :app:recordRoborazziPlayRelease` records them anew).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RemindersScreenshotTest {
    private fun capture(name: String, model: RemindersModel) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                RemindersContent(ScreenState.Ready(model), "11:00", remember { Chrome() }, rememberLazyListState(), ReminderActions())
            }
        }
    }

    // @feature:reminders.page
    // @feature:reminders.missed
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun remindersLight() = capture("reminders-light", sampleReminders)

    // @feature:reminders.page
    // @feature:reminders.missed
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun remindersDark() = capture("reminders-dark", sampleReminders)

    // @feature:reminders.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun remindersEmptyLight() = capture("reminders-empty-light", RemindersModel(emptyList(), 0, emptyList(), emptyList(), null))

    /** A bigger font: the times stay whole. */
    // @feature:reminders.page
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun germanLarge() = capture("reminders-de-large", sampleReminders)
}
