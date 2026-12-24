package com.ensydo.nativeapp.screens.upcoming

import androidx.compose.runtime.CompositionLocalProvider
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.LocalDev
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.PhoneTouch
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The week over Upcoming's list: it stays put, follows the list, and a tap goes to a day. */
@Config(qualifiers = "en-rGB-w412dp-h915dp-xhdpi")
class WeekStripComposeTest : NotesComposeTest() {
    private lateinit var state: LazyListState
    private lateinit var backs: OnBackPressedDispatcher
    private var model = StripFixture.upcoming
    private var calendar: String? = null

    private val ui = Chrome()

    private fun page(strip: Boolean = true, looks: Set<String> = emptySet()) {
        val switch: @Composable () -> Unit = { ViewSwitch(null) {} }
        rule.setContent {
            backs = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            CompositionLocalProvider(LocalDev provides DevState(on = looks)) { EnsydoTheme {
                PhoneTouch {
                    state = rememberLazyListState()
                    val source = remember { StripFixture.source { calendar = it } }
                    UpcomingContent(
                        ScreenState.Ready(model),
                        ui,
                        state,
                        {},
                        { _, _ -> },
                        onView = {},
                        switcher = if (strip) switch else null,
                        strip = if (strip) source else null,
                    )
                }
            } }
        }
        rule.waitForIdle()
    }

    private fun day(date: String) = rule.onNodeWithTag("upcoming-day-$date")

    /** What TalkBack says for a day (the comma after the weekday depends on the locale data's version). */
    private fun said(date: String): String =
        day(date).fetchSemanticsNode().config[SemanticsProperties.ContentDescription].single().replace(Regex("(?<!To)day, "), "day ")

    private fun tap(date: String) {
        day(date).performClick()
        rule.waitForIdle()
    }

    private fun top(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).getUnclippedBoundsInRoot().top

    // @feature:views.upcoming
    @Test
    fun a_day_says_its_date_and_how_much_is_on_it() {
        page()
        // (One of the two tasks on the 14th is done.)
        assertEquals("Monday 14 December, 1 item", said("2026-12-14"))
        assertEquals("Wednesday 16 December, 12 items", said("2026-12-16"))
        assertEquals("Thursday 17 December, Nothing planned", said("2026-12-17"))
        // Today's blue isn't all that says it.
        assertTrue(said("2026-12-15"), said("2026-12-15").startsWith("Today, Tuesday 15 December"))
        day("2026-12-15").assertIsSelected()
    }

    // @feature:views.upcoming
    @Test
    fun a_tap_scrolls_to_the_day_and_the_strip_stays_and_follows_the_list() {
        page()
        val strip = top("upcoming-week")
        tap("2026-12-18")
        day("2026-12-18").assertIsSelected()
        day("2026-12-15").assertIsNotSelected()
        assertEquals(strip, top("upcoming-week"))
        // Its heading is right under the strip.
        val under = top("section-day:2026-12-18") - rule.onNodeWithTag("upcoming-week").getUnclippedBoundsInRoot().bottom
        assertTrue("the heading is $under under the strip", under.value in 0f..24f)

        // Back among the 16th's rows: that day.
        rule.runOnIdle { runBlocking { state.scrollToItem(headStarts(model).first { it.second == "day:2026-12-16" }.first + 3) } }
        rule.onNodeWithTag("tasks").performTouchInput { swipeUp(startY = height * 0.5f, endY = height * 0.4f) }
        rule.waitForIdle()
        day("2026-12-16").assertIsSelected()
    }

    // @feature:views.upcoming
    @Test
    fun an_empty_day_gets_its_heading_while_its_selected() {
        page()
        assertEquals(0, count("section-day:2026-12-17"))
        tap("2026-12-17")
        day("2026-12-17").assertIsSelected()
        rule.onNodeWithTag("upcoming-nothing", useUnmergedTree = true).assertIsDisplayed()
        assertTrue(rule.onNodeWithTag("section-day:2026-12-17", useUnmergedTree = true).fetchSemanticsNode().size.height > 0)
        tap("2026-12-18")
        assertEquals(0, rule.onAllNodesWithTag("section-day:2026-12-17", useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    // @feature:views.upcoming
    @Test
    fun a_past_day_and_one_the_list_doesnt_have_open_the_calendar() {
        page()
        tap("2026-12-14")
        assertEquals("2026-12-14", calendar)
        calendar = null
        // A repeat to come isn't in the list yet.
        tap("2026-12-19")
        assertEquals("2026-12-19", calendar)
        day("2026-12-15").assertIsSelected()
    }

    // @feature:views.upcoming
    @Test
    fun a_day_with_only_events_goes_to_its_day_in_the_schedule() {
        model = StripFixture.withEvents()
        page()
        tap("2026-12-17")
        assertNull(calendar)
        day("2026-12-17").assertIsSelected()
        val offset = state.layoutInfo.visibleItemsInfo.first { it.key == "schedule:2026-12-17" }.offset
        assertTrue("under the strip: $offset", offset in 0..with(rule.density) { 24.dp.roundToPx() })
    }

    // @feature:views.upcoming
    @Test
    fun grouped_by_list_a_day_in_the_schedule_is_gone_to_and_another_opens_the_calendar() {
        model = StripFixture.withEvents(sampleUpcomingByList.copy(today = StripFixture.today.toString()))
        page()
        tap("2026-12-17")
        assertNull(calendar)
        day("2026-12-17").assertIsSelected()
        tap("2026-12-18")
        assertEquals("2026-12-18", calendar)
    }

    // @feature:views.upcoming
    @Test
    fun a_swipe_sideways_shows_the_next_week_and_another_day_brings_its_own_back() {
        page()
        rule.onNodeWithTag("upcoming-week").performTouchInput { swipeLeft() }
        rule.waitForIdle()
        day("2026-12-23").assertIsDisplayed()
        // The list hasn't moved.
        assertEquals(0, state.firstVisibleItemIndex)
        assertNull(calendar)
        tap("2026-12-23")
        rule.onNodeWithTag("upcoming-nothing", useUnmergedTree = true).assertIsDisplayed()
        rule.runOnIdle { runBlocking { state.scrollToItem(headStarts(model).first { it.second == "day:2026-12-16" }.first + 3) } }
        rule.onNodeWithTag("tasks").performTouchInput { swipeUp(startY = height * 0.5f, endY = height * 0.4f) }
        rule.waitForIdle()
        day("2026-12-16").assertIsDisplayed()
        day("2026-12-16").assertIsSelected()
    }

    private fun grip() = rule.onNodeWithTag("upcoming-week-grip")

    private fun height() = rule.onNodeWithTag("upcoming-week").getUnclippedBoundsInRoot().let { it.bottom - it.top }

    // @feature:views.upcoming
    @Test
    fun pulled_down_its_the_month_and_back_closes_it() {
        page()
        val week = height()
        rule.onNodeWithTag("upcoming-week").performTouchInput { swipeDown(startY = top + 5f, endY = bottom + 600f) }
        rule.waitForIdle()
        rule.onNodeWithTag("upcoming-month").assertTextEquals("December")
        day("2026-12-31").assertIsDisplayed()
        day("2026-12-15").assertIsSelected()
        assertTrue(height() > week + 150.dp)
        rule.runOnUiThread { backs.onBackPressed() }
        rule.waitForIdle()
        assertEquals(0, count("upcoming-month"))
        assertEquals(week, height())
        day("2026-12-15").assertIsDisplayed()
    }

    // Most phones' density isn't a whole number: what each row rounds up mustn't push the last one's dots out.
    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "en-rGB-w412dp-h915dp-420dpi")
    fun the_months_last_row_isnt_cut_off() {
        page()
        grip().performClick()
        rule.waitForIdle()
        val last = rule.onNodeWithTag("upcoming-day-2026-12-31").getUnclippedBoundsInRoot().bottom
        val end = rule.onNodeWithTag("upcoming-week-days", useUnmergedTree = true).getUnclippedBoundsInRoot().bottom
        assertTrue("the last row ends at $last, the strip's days at $end", last <= end + 0.1.dp)
    }

    // @feature:views.upcoming
    @Test
    fun the_handle_opens_the_month_and_a_day_picked_closes_it_to_its_week() {
        page()
        grip().assertContentDescriptionEquals("Show the month").performClick()
        rule.waitForIdle()
        grip().assertContentDescriptionEquals("Show the week")
        tap("2026-12-23")
        assertEquals(0, count("upcoming-month"))
        day("2026-12-23").assertIsDisplayed()
        day("2026-12-23").assertIsSelected()
        rule.onNodeWithTag("upcoming-nothing", useUnmergedTree = true).assertIsDisplayed()
    }

    // @feature:views.upcoming
    @Test
    fun a_swipe_sideways_in_the_month_shows_the_next_and_the_handle_closes_it_there() {
        page()
        grip().performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("upcoming-week").performTouchInput { swipeLeft() }
        rule.waitForIdle()
        rule.onNodeWithTag("upcoming-month").assertTextEquals("January")
        grip().performClick()
        rule.waitForIdle()
        // Its first week.
        day("2027-01-01").assertIsDisplayed()
        // A day beyond the week ahead with tasks: they're under Later.
        rule.onNodeWithTag("upcoming-week").performTouchInput { swipeLeft() }
        rule.waitForIdle()
        tap("2027-01-05")
        assertNull(calendar)
        assertEquals(headStarts(model).first { it.second == "later" }.first, state.layoutInfo.visibleItemsInfo.first { it.key == "head:later" }.index)
    }

    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "de-w360dp-h740dp-xhdpi", fontScale = 2f)
    fun with_large_text_the_title_stays_whole_and_view_options_move_into_more() {
        page()
        rule.onNodeWithTag("view-options").assertDoesNotExist()
        assertTrue(ui.viewInMore)
    }

    /** The darker header's title is larger and its buttons wider. */
    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "de-w360dp-h740dp-xhdpi")
    fun under_the_darker_header_view_options_make_room_sooner() {
        page(looks = setOf("list-header=D"))
        rule.onNodeWithTag("view-options").assertDoesNotExist()
        assertTrue(ui.viewInMore)
    }

    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "de-w360dp-h740dp-xhdpi")
    fun with_room_view_options_stay_in_the_header() {
        page()
        rule.onNodeWithTag("view-options").assertIsDisplayed()
        assertTrue(!ui.viewInMore)
    }

    // @feature:views.upcoming
    @Test
    fun without_the_new_bar_theres_no_switch_and_no_strip() {
        page(strip = false)
        assertEquals(0, count("upcoming-week"))
        assertEquals(0, count("upcoming-parts"))
    }
}
