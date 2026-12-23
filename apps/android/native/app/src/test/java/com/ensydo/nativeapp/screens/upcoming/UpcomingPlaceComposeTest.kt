package com.ensydo.nativeapp.screens.upcoming

import android.app.Application
import android.content.Context
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.text.TextLayoutResult
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.calendar.CalendarViewModel
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import java.util.concurrent.CountDownLatch
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.robolectric.annotation.Config

/** Upcoming with the new bottom bar: a switch under its header shows the list or the calendar in its place. */
class UpcomingPlaceComposeTest : NotesComposeTest() {
    /** The core; the months beside the one shown come once [others] opens (null: at once). */
    private class Fake(private val others: CountDownLatch? = null) : ScreenSource {
        private val upcoming = javaClass.getResource("/upcoming-events.json")!!.readText()
        private val month = javaClass.getResource("/calendar-month.json")!!.readText()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? = when {
            key == Route.Upcoming.coreKey -> upcoming
            JSONObject(key).getString("screen") == "calendar" -> month.also { if (JSONObject(key).has("month")) others?.await() }
            else -> null
        }

        override fun send(event: () -> JSONObject) = Unit
    }

    private val prefs = ApplicationProvider.getApplicationContext<Application>().getSharedPreferences("upcoming-test", Context.MODE_PRIVATE)

    private fun store() = UpcomingPartStore { prefs }

    private fun place(parts: UpcomingPartStore, screens: ScreenSource = Fake()) {
        val vm = UpcomingViewModel(screens)
        val calendar = CalendarViewModel(screens)
        rule.setContent {
            EnsydoTheme { UpcomingPlace(parts, vm, calendar, remember { Chrome() }, {}, { _, _ -> }, onRoutine = { _, _, _ -> }) }
        }
    }

    // @feature:views.upcoming
    // @feature:calendar.views
    @Test
    fun the_switch_shows_the_calendars_views_in_upcomings_place_and_the_list_again() {
        place(store())
        await { count("upcoming-part-list") == 1 }
        rule.onNodeWithTag("upcoming-part-list").assertIsSelected()
        rule.onNodeWithTag("upcoming-part-month").assertIsNotSelected()
        assertEquals(1, count("tasks"))
        val there = rule.onNodeWithTag("upcoming-parts").getUnclippedBoundsInRoot()

        for (view in listOf("month", "3day", "week")) {
            rule.onNodeWithTag("upcoming-part-$view").performClick()
            await { count("calendar-title") == 1 }
            // Still Upcoming, with the same switch in the same place.
            assertEquals(1, count(Route.Upcoming.tag))
            assertEquals(0, count("tasks"))
            rule.onNodeWithTag("upcoming-part-$view").assertIsSelected()
            assertEquals(there, rule.onNodeWithTag("upcoming-parts").getUnclippedBoundsInRoot())
        }

        rule.onNodeWithTag("upcoming-part-list").performClick()
        await { count("tasks") == 1 }
        assertEquals(0, count("calendar-title"))
    }

    // @feature:calendar.views
    @Test
    fun a_day_opened_in_the_month_goes_back_to_it_by_the_month_tab() {
        val others = CountDownLatch(1)
        place(store(), Fake(others))
        await { count("upcoming-part-month") == 1 }
        rule.onNodeWithTag("upcoming-part-month").performClick()
        await { count("calendar-month-day") > 0 }
        val shown = rule.onAllNodesWithTag("calendar-month-day").fetchSemanticsNodes().filter { it.boundsInRoot.width > 0f }
        // Tapped where it is, not by its number: the months beside come later, and would count before it.
        others.countDown()
        await { count("calendar-month-day") > shown.size }
        rule.onRoot().performTouchInput { click(shown[14].boundsInRoot.center) }
        await { count("calendar-month-day") == 0 }
        rule.onNodeWithTag("upcoming-part-month").assertIsSelected()

        rule.onNodeWithTag("upcoming-part-month").performClick()
        await { count("calendar-month-day") > 0 }
    }

    /** The largest text on a narrow phone: the names get smaller together, none is cut. */
    // @feature:calendar.views
    @Test
    @Config(qualifiers = "de-w360dp-h740dp-xxhdpi", fontScale = 2f)
    fun large_text_cuts_none_of_the_names() {
        rule.setContent { EnsydoTheme { ViewSwitch(null) {} } }
        val names = rule.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.GetTextLayoutResult), useUnmergedTree = true).fetchSemanticsNodes()
        assertEquals(4, names.size)
        for (n in names) {
            val out = mutableListOf<TextLayoutResult>()
            n.config[SemanticsActions.GetTextLayoutResult].action!!(out)
            assertFalse("cut: ${out.single().layoutInput.text}", out.single().isLineEllipsized(0))
        }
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
