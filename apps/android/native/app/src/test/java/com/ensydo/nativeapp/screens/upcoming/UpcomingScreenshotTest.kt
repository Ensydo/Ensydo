package com.ensydo.nativeapp.screens.upcoming

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.PartHead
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
     * The core's week of events at noon on 2026-12-15 (upcoming-events.json, written by the core's
     * test) above the sample's tasks, their days seen from the 15th.
     */
    private val withEvents = UpcomingModel.parse(JSONObject(javaClass.getResource("/upcoming-events.json")!!.readText())).let { core ->
        sampleUpcoming.copy(
            today = core.today,
            events = core.events,
            parts = sampleUpcoming.parts.map { p ->
                val h = p.head
                if (h is PartHead.Group && h.kind == "day") p.copy(head = h.copy(days = h.days + 1)) else p
            },
        )
    }

    /** 2026-12-15 12:00 in Berlin: the sample's "now". */
    private val noon = 1_797_332_400_000L

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("upcoming-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("upcoming-dark")

    // @feature:calendars.events-in-today
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun eventsLight() = capture("upcoming-events-light", withEvents, noon)

    // @feature:calendars.events-in-today
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun eventsDark() = capture("upcoming-events-dark", withEvents, noon)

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
