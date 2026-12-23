package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.ColorChoice
import com.ensydo.nativeapp.ui.ColorPanel
import com.ensydo.nativeapp.ui.ColorPick
import com.ensydo.nativeapp.ui.ColorPicker
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.SwatchPick
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Settings › Calendars and its Add calendar sheet at the phone's 412 dp, light and dark, from the
 * core's screen (calendars-settings.json, written by the core's test), against app/screenshots.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CalendarsScreenshotTest {
    private val model = CalendarsModel.parse(JSONObject(javaClass.getResource("/calendars-settings.json")!!.readText()))

    /** The core's swatches, the palette's first eight with the fresh colour picked. */
    private val colors = object : ColorPicker {
        override suspend fun pick(color: String?, change: ColorPick?) = ColorChoice(
            color,
            ColorPanel(color == null, listOf("red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal").map { SwatchPick(it, it == color) }, null),
        )
    }

    private fun capture(name: String, content: @androidx.compose.runtime.Composable () -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { content() }
        }
    }

    private fun page(name: String) = capture(name) { CalendarsContent(ScreenState.Ready(model), Chrome(), {}, {}, {}, {}) }

    /** The sheet's body on the sheet's colour, with the core's check of a link that isn't one. */
    private fun add(name: String) = capture(name) {
        Box(Modifier.background(LocalColors.current.popover)) { AddCalendarBody(model.freshColor, model.check, colors) { _, _, _ -> } }
    }

    /** A calendar's sheet: Family, notifying 30 minutes before, so the all-day switch shows too. */
    private fun sheet(name: String) = capture(name) {
        Box(Modifier.background(LocalColors.current.popover)) {
            CalendarBody(model.calendars.first(), null, colors, model.notifyChoices, model.allDayAt, {}, {}, {}, {}, {})
        }
    }

    // @feature:calendars.manage
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = page("calendars-light")

    // @feature:calendars.notifications
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun sheetLight() = sheet("calendars-sheet-light")

    // @feature:calendars.notifications
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun sheetDark() = sheet("calendars-sheet-dark")

    // @feature:calendars.manage
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = page("calendars-dark")

    // @feature:calendars.manage
    /** German at a large text size: the planning hours go under the days' names, none cut. */
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun germanLarge() = page("calendars-de-large")

    // @feature:calendars.add-ics
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun addLight() = add("calendars-add-light")

    // @feature:calendars.add-ics
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun addDark() = add("calendars-add-dark")
}
