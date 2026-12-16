package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.pager.rememberPagerState
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The calendar's month at the phone's 412 dp, light and dark, from the core's own model for the
 * web comparison's sample (src/test/resources/calendar-month.json), against the recorded images
 * in app/screenshots (`./gradlew :app:recordRoborazziRelease` records them anew).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CalendarScreenshotTest {
    private val model = CalendarModel.parse(JSONObject(javaClass.getResource("/calendar-month.json")!!.readText()))

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            CalendarContent(rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES }) { ScreenState.Ready(model) }
        }
    }

    // @feature:calendar.views @feature:calendar.repeats
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("calendar-month-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("calendar-month-dark")
}
