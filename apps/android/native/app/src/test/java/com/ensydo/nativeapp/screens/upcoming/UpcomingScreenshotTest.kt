package com.ensydo.nativeapp.screens.upcoming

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
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Upcoming at the phone's 412 dp, light and dark, against the recorded images in app/screenshots
 * (`./gradlew :app:recordRoborazziPlayRelease` records them anew after a change on purpose).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class UpcomingScreenshotTest {
    private fun capture(name: String, model: UpcomingModel = sampleUpcoming, now: Long = 0) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                UpcomingContent(ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> }, now = now, onView = {})
            }
        }
    }

    /**
     * The core's Upcoming at noon on 2026-12-15 with a week of events and two tasks
     * (upcoming-events.json, written by the core's test): by date, each day's events under it.
     */
    private val withEvents = UpcomingModel.parse(JSONObject(javaClass.getResource("/upcoming-events.json")!!.readText()))

    /** The same grouped by list (upcoming-events-by-list.json): the week in a Schedule above. */
    private val withEventsByList = UpcomingModel.parse(JSONObject(javaClass.getResource("/upcoming-events-by-list.json")!!.readText()))

    /** 2026-12-15 12:00 in Berlin: the sample's "now". */
    private val noon = 1_797_332_400_000L

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("upcoming-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("upcoming-dark")

    // @feature:calendars.events-under-day
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun eventsLight() = capture("upcoming-events-light", withEvents, noon)

    // @feature:calendars.events-under-day
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun eventsDark() = capture("upcoming-events-dark", withEvents, noon)

    // @feature:calendars.events-under-day
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi")
    fun eventsGermanLight() = capture("upcoming-events-de-light", withEvents, noon)

    // @feature:calendars.events-under-day
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi")
    fun eventsGermanDark() = capture("upcoming-events-de-dark", withEvents, noon)

    // @feature:calendars.events-in-today
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun eventsByListLight() = capture("upcoming-events-by-list-light", withEventsByList, noon)

    // Grouped by list (View options, 4jaNp1Lu), completed tasks in their section: the chip above.
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun byListLight() = capture("upcoming-by-list-light", sampleUpcomingByList)

    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun byListDark() = capture("upcoming-by-list-dark", sampleUpcomingByList)
}
