package com.ensydo.nativeapp.screens.upcoming

import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.list.MemFolds
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArraySet

/** Upcoming's Schedule over the core's model: the week's days above the tasks, a tap opens an event's details. */
class UpcomingScheduleComposeTest : NotesComposeTest() {
    /** The core: Upcoming with a calendar's week (upcoming-events.json, the core's), and an event's details. */
    private class Fake : ScreenSource {
        val watching = CopyOnWriteArraySet<String>()
        private val upcoming = javaClass.getResource("/upcoming-events.json")!!.readText()
        private val event = javaClass.getResource("/calendar-event.json")!!.readText()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watching += key
            onChange()
            return AutoCloseable { watching -= key }
        }

        override fun read(key: String): String? = when (key) {
            Route.Upcoming.coreKey -> upcoming
            Route.Calendar.eventKeyOf("home/l") -> event
            else -> null
        }

        override fun send(event: () -> JSONObject) = Unit
    }

    // @feature:calendars.events-in-today
    @Config(qualifiers = "w412dp-h915dp")
    @Test
    fun the_weeks_days_show_and_a_tap_opens_an_events_details() {
        val screens = Fake()
        val vm = UpcomingViewModel(screens)
        rule.setContent { EnsydoTheme { UpcomingScreen(vm, Chrome(), {}, { _, _ -> }) } }
        // The core's first frame: nothing is drawn before it.
        await { count("section-schedule") > 0 }
        for (date in listOf("2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21")) {
            assertTrue(date, rule.onAllNodes(hasTestTag("schedule-day-$date")).fetchSemanticsNodes().isNotEmpty())
        }
        // The party shows on both its days.
        assertTrue(count("event-2026-12-15/home/p") == 1 && count("event-2026-12-16/home/p") == 1)
        rule.onNodeWithTag("event-2026-12-15/home/l").performClick()
        await { count("event-details") == 1 }
        assertTrue(Route.Calendar.eventKeyOf("home/l") in screens.watching)
    }

    /** The Schedule's heading folds its days away, kept on the device as the web's `schedule:upcoming`. */
    // @feature:calendars.events-in-today
    @Test
    fun the_schedules_heading_folds_its_days_and_the_device_keeps_it() {
        val store = MemFolds()
        val vm = UpcomingViewModel(Fake(), store = store)
        rule.setContent { EnsydoTheme { UpcomingScreen(vm, Chrome(), {}, { _, _ -> }) } }
        await { count("schedule-day-2026-12-15") == 1 }
        rule.onNode(hasTestTag("section-schedule") and inSight).performClick()
        await { count("schedule-day-2026-12-15") == 0 }
        // The heading stays, to unfold it again.
        rule.onNode(hasTestTag("section-schedule") and inSight).assertExists()
        await { "schedule:upcoming" in store.keys }
        // Another time (a new page): it opens folded.
        val again = UpcomingViewModel(Fake(), store = store)
        await { again.scheduleFold.folded.value }
        rule.runOnIdle { vm.scheduleFold.toggle() }
        await { count("schedule-day-2026-12-15") == 1 }
        await { "schedule:upcoming" !in store.keys }
    }
}
