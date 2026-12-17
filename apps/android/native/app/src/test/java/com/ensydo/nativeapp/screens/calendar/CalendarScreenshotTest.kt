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
    private fun json(name: String) = JSONObject(javaClass.getResource("/$name")!!.readText())
    private val model = CalendarModel.parse(json("calendar-month.json"))
    private val days = CalendarDaysModel.parse(json("calendar-days.json"))
    private val schedule = CalendarDaysModel.parse(json("calendar-schedule.json"))

    private fun capture(name: String, range: CalendarRange = CalendarRange.Month) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            CalendarContent(
                rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES },
                monthOf = { ScreenState.Ready(model) },
                range = range,
                now = { java.time.LocalTime.of(10, 0) },
                daysOf = { ScreenState.Ready(if (range == CalendarRange.Schedule) schedule else days) },
            )
        }
    }

    // @feature:calendar.views @feature:calendar.repeats
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("calendar-month-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("calendar-month-dark")

    // @feature:calendar.views
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun threeDaysLight() = capture("calendar-3day-light", CalendarRange.ThreeDays)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun threeDaysDark() = capture("calendar-3day-dark", CalendarRange.ThreeDays)

    // @feature:calendar.views
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun scheduleLight() = capture("calendar-schedule-light", CalendarRange.Schedule)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun scheduleDark() = capture("calendar-schedule-dark", CalendarRange.Schedule)
}
