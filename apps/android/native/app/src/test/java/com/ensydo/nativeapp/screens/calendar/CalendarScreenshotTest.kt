package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.unit.dp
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
 * in app/screenshots (`./gradlew :app:recordRoborazziPlayRelease` records them anew).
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

    /** At twice the text: the day numbers and today's circle grow, the date stays in the today icon. */
    // @feature:calendar.views
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 2f)
    fun largeText() = capture("calendar-month-font2-light")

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

    private val lunch = CalendarEventModel.parse(json("calendar-event.json"))

    /** The event sheet's content on the sheet's colour (a sheet is a window of its own). */
    private fun captureEvent(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = com.ensydo.nativeapp.ui.LocalColors.current
            androidx.compose.foundation.layout.Box(
                androidx.compose.ui.Modifier.background(c.popover).padding(horizontal = 20.dp, vertical = 16.dp),
            ) { EventDetails(lunch, onMakeTask = {}) }
        }
    }

    // @feature:calendar.events
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun eventLight() = captureEvent("calendar-event-light")

    // @feature:calendar.events
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun eventDark() = captureEvent("calendar-event-dark")

    private val layers = CalendarLayersModel.parse(json("calendar-layers.json"))

    /** The layers' sheet content on the sheet's colour: lists with an area, routines, calendars, two hidden. */
    private fun captureLayers(name: String) = run {
        // Routines' Lucide icons are read off the main thread; read them first, so the capture doesn't depend on the tests' order.
        kotlinx.coroutines.runBlocking {
            com.ensydo.nativeapp.ui.Icons.lucide(androidx.test.core.app.ApplicationProvider.getApplicationContext())
        }
        captureLayersNow(name)
    }

    private fun captureLayersNow(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = com.ensydo.nativeapp.ui.LocalColors.current
            androidx.compose.foundation.layout.Box(
                androidx.compose.ui.Modifier.background(c.popover).padding(vertical = 16.dp),
            ) { CalendarLayers(layers, {}) }
        }
    }

    /** The ⋮'s card on the calendar: its rows, or on their page what the calendar shows. */
    private fun captureMenu(name: String, page: MenuPage, switched: Boolean = true) {
        kotlinx.coroutines.runBlocking {
            com.ensydo.nativeapp.ui.Icons.lucide(androidx.test.core.app.ApplicationProvider.getApplicationContext())
        }
        captureRoboImage("screenshots/$name.png") {
            EnsydoTheme {
                val still = com.ensydo.nativeapp.ui.Motion(reduced = true)
                androidx.compose.runtime.CompositionLocalProvider(com.ensydo.nativeapp.ui.LocalMotion provides still) {
                    androidx.compose.foundation.layout.Box(
                        androidx.compose.ui.Modifier.fillMaxSize().background(com.ensydo.nativeapp.ui.LocalColors.current.background),
                    ) { CalendarMenu(page, {}, CalendarRange.Week, if (switched) null else ({}), null, { ScreenState.Ready(layers) }, {}) }
                }
            }
        }
    }

    // @feature:calendar.views
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun menuLight() = captureMenu("calendar-menu-light", MenuPage.Main)

    // @feature:calendar.views
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun menuDark() = captureMenu("calendar-menu-dark", MenuPage.Main)

    /** The calendar on its own: its views are in the card. */
    // @feature:calendar.views
    @Test
    @Config(qualifiers = "de-w360dp-h740dp-xxhdpi", fontScale = 1.5f)
    fun menuViewsLargeText() = captureMenu("calendar-menu-views-large", MenuPage.Main, switched = false)

    // @feature:calendar.layers
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun menuLayersDark() = captureMenu("calendar-menu-layers-dark", MenuPage.Layers)

    // @feature:calendar.layers
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun layersLight() = captureLayers("calendar-layers-light")

    // @feature:calendar.layers
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun layersDark() = captureLayers("calendar-layers-dark")
}
