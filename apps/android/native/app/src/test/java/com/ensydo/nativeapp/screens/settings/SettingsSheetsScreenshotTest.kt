package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.testing.withActivity
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The small sheets Settings opens, in their own window: a choice of a few, and a new name. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SettingsSheetsScreenshotTest {
    private val compose = composeRule()

    @get:Rule
    val chain = withActivity(compose)

    @OptIn(ExperimentalRoborazziApi::class)
    private fun open(name: String, tag: String, page: @Composable () -> Unit) {
        compose.setContent { EnsydoTheme { Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { page() } } }
        compose.onNode(hasTestTag(tag)).performClick()
        compose.waitForIdle()
        captureScreenRoboImage("screenshots/$name.png")
    }

    private fun choice(name: String) = open(name, "week-start") {
        SelectRow("Week starts on", listOf("Monday", "Saturday", "Sunday"), "Monday", "week-start", { it }, desc = "For the calendar and the date picker.") {}
    }

    // @feature:settings.formats
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun choiceLight() = choice("settings-choice-light")

    // @feature:settings.formats
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun choiceDark() = choice("settings-choice-dark")

    // @feature:settings.templates
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun renameTemplate() = open("template-rename-light", "template-rename") {
        TemplateSettingsSection(listOf(TemplateRow("x1", "Trip", null, null, "blue", 12)), noTemplateActions)
    }
}
