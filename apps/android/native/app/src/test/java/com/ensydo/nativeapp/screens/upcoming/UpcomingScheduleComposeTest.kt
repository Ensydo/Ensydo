package com.ensydo.nativeapp.screens.upcoming

import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.list.MemFolds
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArraySet

/**
 * Upcoming's events over the core's model: by date each day's under its day, otherwise the week's
 * days in a Schedule after the tasks; a tap opens an event's details.
 */
class UpcomingScheduleComposeTest : NotesComposeTest() {
    /** The core: Upcoming with a calendar's week and two tasks ([sample], the core's), and an event's details. */
    private class Fake(sample: String = "/upcoming-events.json") : ScreenSource {
        val watching = CopyOnWriteArraySet<String>()
        private val upcoming = javaClass.getResource(sample)!!.readText()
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

    /** By date (the default), each day's events are under its heading, above its tasks: no Schedule of their own (6zRmgfRH). */
    // @feature:calendars.events-under-day
    @Test
    fun by_date_each_days_events_are_under_its_day_and_a_tap_opens_an_events_details() {
        val screens = Fake()
        val vm = UpcomingViewModel(screens)
        rule.setContent { EnsydoTheme { UpcomingScreen(vm, Chrome(), {}, { _, _ -> }) } }
        // The core's first frame: nothing is drawn before it.
        await { count("schedule-day-2026-12-15") == 1 }
        assertEquals(0, count("section-schedule"))
        // Tomorrow: its heading, its events, then its task.
        val head = rule.onNode(hasTestTag("section-day:2026-12-16") and inSight).fetchSemanticsNode().boundsInRoot
        val events = rule.onNodeWithTag("schedule-day-2026-12-16").fetchSemanticsNode().boundsInRoot
        val task = rule.onNodeWithText("Call the dentist").fetchSemanticsNode().boundsInRoot
        assertTrue(head.bottom <= events.top && events.bottom <= task.top)
        // A day with events and no tasks has its heading too.
        rule.onNode(hasTestTag("section-day:2026-12-17") and inSight).assertExists()
        // The party shows on both its days.
        assertTrue(count("event-2026-12-15/home/p") == 1 && count("event-2026-12-16/home/p") == 1)
        rule.onNodeWithTag("event-2026-12-15/home/l").performClick()
        await { count("event-details") == 1 }
        assertTrue(Route.Calendar.eventKeyOf("home/l") in screens.watching)
    }

    /** Grouped otherwise (by list), the week's days are in a Schedule of their own after the groups (6zRmgfRH). */
    // @feature:calendars.events-in-today
    @Config(qualifiers = "w412dp-h915dp")
    @Test
    fun by_list_the_weeks_days_show_after_the_tasks_and_a_tap_opens_an_events_details() {
        val screens = Fake("/upcoming-events-by-list.json")
        val vm = UpcomingViewModel(screens)
        rule.setContent { EnsydoTheme { UpcomingScreen(vm, Chrome(), {}, { _, _ -> }) } }
        // The core's first frame: nothing is drawn before it.
        await { count("section-schedule") > 0 }
        for (date in listOf("2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21")) {
            assertTrue(date, rule.onAllNodes(hasTestTag("schedule-day-$date")).fetchSemanticsNodes().isNotEmpty())
        }
        // No day's heading has them, and they come after the tasks.
        assertEquals(0, count("section-day:2026-12-17"))
        val task = rule.onNodeWithText("Call the dentist").fetchSemanticsNode().boundsInRoot
        val schedule = rule.onNode(hasTestTag("section-schedule") and inSight).fetchSemanticsNode().boundsInRoot
        assertTrue(task.bottom <= schedule.top)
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
        val vm = UpcomingViewModel(Fake("/upcoming-events-by-list.json"), store = store)
        rule.setContent { EnsydoTheme { UpcomingScreen(vm, Chrome(), {}, { _, _ -> }) } }
        await { count("schedule-day-2026-12-15") == 1 }
        rule.onNode(hasTestTag("section-schedule") and inSight).performClick()
        await { count("schedule-day-2026-12-15") == 0 }
        // The heading stays, to unfold it again.
        rule.onNode(hasTestTag("section-schedule") and inSight).assertExists()
        await { "schedule:upcoming" in store.keys }
        // Another time (a new page): it opens folded.
        val again = UpcomingViewModel(Fake("/upcoming-events-by-list.json"), store = store)
        await { again.scheduleFold.folded.value }
        rule.runOnIdle { vm.scheduleFold.toggle() }
        await { count("schedule-day-2026-12-15") == 1 }
        await { "schedule:upcoming" !in store.keys }
    }
}
