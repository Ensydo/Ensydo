package com.ensydo.nativeapp.screens.upcoming

import android.app.Application
import android.content.Context
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.calendar.CalendarViewModel
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** Upcoming with the new bottom bar: a switch in its header shows the list or the calendar in its place. */
class UpcomingPlaceComposeTest : NotesComposeTest() {
    private class Fake : ScreenSource {
        private val upcoming = javaClass.getResource("/upcoming-events.json")!!.readText()
        private val month = javaClass.getResource("/calendar-month.json")!!.readText()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? = when (key) {
            Route.Upcoming.coreKey -> upcoming
            Route.Calendar.keyOf(null) -> month
            else -> null
        }

        override fun send(event: () -> JSONObject) = Unit
    }

    private val prefs = ApplicationProvider.getApplicationContext<Application>().getSharedPreferences("upcoming-test", Context.MODE_PRIVATE)

    private fun store() = UpcomingPartStore { prefs }

    private fun place(parts: UpcomingPartStore) {
        val screens = Fake()
        val vm = UpcomingViewModel(screens)
        val calendar = CalendarViewModel(screens)
        rule.setContent {
            EnsydoTheme { UpcomingPlace(parts, vm, calendar, remember { Chrome() }, {}, { _, _ -> }, onRoutine = { _, _, _ -> }) }
        }
    }

    // @feature:views.upcoming
    // @feature:calendar.views
    @Test
    fun the_switch_shows_the_calendar_in_upcomings_place_and_back() {
        place(store())
        await { count("upcoming-part-list") == 1 }
        rule.onNodeWithTag("upcoming-part-list").assertIsSelected()
        rule.onNodeWithTag("upcoming-part-calendar").assertIsNotSelected()
        assertEquals(1, count("tasks"))

        rule.onNodeWithTag("upcoming-part-calendar").performClick()
        await { count("calendar-month") > 0 }
        // Still Upcoming, with the same switch in the calendar's header.
        assertEquals(1, count(Route.Upcoming.tag))
        assertEquals(0, count("tasks"))
        rule.onNodeWithTag("upcoming-part-calendar").assertIsSelected()

        rule.onNodeWithTag("upcoming-part-list").performClick()
        await { count("tasks") == 1 }
        assertEquals(0, count("calendar-title"))
    }

    // @feature:views.upcoming
    @Test
    fun it_opens_as_it_was_left() {
        val left = store()
        left.choose(UpcomingPart.Calendar)
        await { prefs.getString(UpcomingPartStore.KEY, null) == "calendar" }
        place(store())
        await { count("calendar-title") == 1 }
        assertEquals(0, count("tasks"))
    }
}
