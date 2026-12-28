package com.ensydo.nativeapp.screens.upcoming

import android.app.Application
import android.content.Context
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.swipe
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.text.TextLayoutResult
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.calendar.CalendarRange
import com.ensydo.nativeapp.screens.calendar.CalendarRangeStore
import com.ensydo.nativeapp.screens.calendar.CalendarViewModel
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.Motion
import com.ensydo.nativeapp.ui.TabGlide
import java.util.concurrent.CountDownLatch
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** Upcoming with the new bottom bar: a switch under its header shows the list or the calendar in its place. */
class UpcomingPlaceComposeTest : NotesComposeTest() {
    /** The core; the months beside the one shown come once [others] opens (null: at once), and the strip has its days with [strip]. */
    private class Fake(private val others: CountDownLatch? = null, private val strip: Boolean = false) : ScreenSource {
        private val upcoming = javaClass.getResource("/upcoming-events.json")!!.readText()
        private val month = javaClass.getResource("/calendar-month.json")!!.readText()
        private val days = javaClass.getResource("/calendar-days.json")!!.readText()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? = when {
            key == Route.Upcoming.coreKey -> upcoming
            JSONObject(key).getString("screen") == "calendar" -> month.also { if (JSONObject(key).has("month")) others?.await() }
            strip && JSONObject(key).getString("screen") == "calendarDays" -> days.takeIf { JSONObject(key).optString("from", FIRST) == FIRST }
            else -> null
        }

        override fun send(event: () -> JSONObject) = Unit

        private companion object {
            /** The strip's first day, and the only page of days there is. */
            const val FIRST = "2026-12-14"
        }
    }

    private val prefs = ApplicationProvider.getApplicationContext<Application>().getSharedPreferences("upcoming-test", Context.MODE_PRIVATE)

    private fun store() = UpcomingPartStore { prefs }

    private val ui = Chrome()

    private fun place(parts: UpcomingPartStore, screens: ScreenSource = Fake()) {
        val vm = UpcomingViewModel(screens)
        val calendar = CalendarViewModel(screens)
        rule.setContent {
            EnsydoTheme { UpcomingPlace(parts, vm, calendar, ui, {}, { _, _ -> }, onRoutine = { _, _, _ -> }) }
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
            await { count("calendar-view") == 1 }
            // Still Upcoming, with the same switch in the same place.
            assertEquals(1, count(Route.Upcoming.tag))
            assertEquals(0, count("tasks"))
            rule.onNodeWithTag("upcoming-part-$view").assertIsSelected()
            assertEquals(there, rule.onNodeWithTag("upcoming-parts").getUnclippedBoundsInRoot())
        }

        rule.onNodeWithTag("upcoming-part-list").performClick()
        await { count("tasks") == 1 }
        assertEquals(0, count("calendar-view"))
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
        await { count("calendar-view") == 1 }
        assertEquals(0, count("tasks"))
    }

    // @feature:views.upcoming
    // @feature:calendar.views
    @Test
    fun a_day_opened_from_the_strip_is_still_open_after_android_ended_the_app() {
        lateinit var back: OnBackPressedDispatcher
        val vm = UpcomingViewModel(Fake(strip = true))
        val calendar = CalendarViewModel(Fake(strip = true))
        val restore = StateRestorationTester(rule)
        restore.setContent {
            back = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            // (A new one after the restore, as the process is: only what's saved comes back.)
            val parts = remember { store() }
            EnsydoTheme { UpcomingPlace(parts, vm, calendar, ui, {}, { _, _ -> }, onRoutine = { _, _, _ -> }) }
        }
        await { count("upcoming-day-2026-12-14") == 1 }
        rule.onNodeWithTag("upcoming-day-2026-12-14").performClick()
        await { count("calendar-view") == 1 }
        rule.waitForIdle()
        val title = words("list-title")

        restore.emulateSavedInstanceStateRestore()
        await { count("calendar-view") == 1 || count("tasks") == 1 }
        rule.waitForIdle()
        assertEquals(1, count("calendar-view"))
        assertEquals(title, words("list-title"))

        // And Back still goes to the list.
        rule.runOnUiThread { back.onBackPressed() }
        await { count("tasks") == 1 }
        assertEquals(0, count("calendar-view"))
    }

    private fun tapAgain() = rule.runOnUiThread { ui.placeAgain!!.tap() }

    // @feature:views.upcoming
    // @feature:calendar.views
    @Test
    fun the_bars_upcoming_tapped_again_goes_through_the_views_and_says_which() {
        place(store())
        await { count("upcoming-part-list") == 1 }
        for ((view, name) in listOf("3day" to "3 days", "week" to "Week", "month" to "Month", "list" to "List", "3day" to "3 days")) {
            tapAgain()
            awaitNode("upcoming-part-$view") { it.config.getOrNull(SemanticsProperties.Selected) == true }
            assertEquals(if (view == "list") 1 else 0, count("tasks"))
            rule.onNodeWithTag("upcoming-said").assertContentDescriptionEquals(name)
        }
        // Kept, as a tap on the switch is.
        await { prefs.getString(UpcomingPartStore.KEY, null) == "calendar" }
    }

    // @feature:views.upcoming
    @Test
    fun tapped_again_in_a_scrolled_list_it_goes_to_the_top_first() {
        place(store())
        await { count("upcoming-part-list") == 1 }
        rule.onNodeWithTag("tasks").performScrollToIndex(6)
        tapAgain()
        await { rule.onNodeWithTag("tasks").fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value() == 0f }
        rule.onNodeWithTag("upcoming-part-list").assertIsSelected()

        tapAgain()
        awaitNode("upcoming-part-3day") { it.config.getOrNull(SemanticsProperties.Selected) == true }
    }

    // @feature:calendar.views
    @Test
    fun tapped_again_from_another_month_or_a_day_it_goes_to_today_first() {
        place(store())
        await { count("upcoming-part-month") == 1 }
        rule.onNodeWithTag("upcoming-part-month").performClick()
        await { count("calendar-month-day") > 0 }
        rule.waitForIdle()
        val title = words("list-title")
        // The month after.
        rule.onRoot().performTouchInput { swipeLeft(startX = right * 0.9f, endX = right * 0.1f) }
        rule.waitForIdle()
        assertNotEquals(title, words("list-title"))
        tapAgain()
        rule.waitForIdle()
        rule.onNodeWithTag("upcoming-part-month").assertIsSelected()
        assertEquals(title, words("list-title"))

        // A day opened in it.
        val day = rule.onAllNodesWithTag("calendar-month-day").fetchSemanticsNodes().filter { it.boundsInRoot.width > 0f }[14]
        rule.onRoot().performTouchInput { click(day.boundsInRoot.center) }
        await { count("calendar-month-day") == 0 }
        tapAgain()
        await { count("calendar-month-day") > 0 }

        // Today's: on to the list.
        rule.waitForIdle()
        tapAgain()
        await { count("tasks") == 1 }
    }

    private fun parts() = rule.onNodeWithTag("upcoming-parts").fetchSemanticsNode().boundsInRoot

    private fun handle() = rule.onNodeWithTag("calendar-views-handle").fetchSemanticsNode().boundsInRoot

    /** Month, with its switch out, held by a handle. */
    private fun month(kept: CalendarRangeStore, motion: Boolean = true) {
        val vm = UpcomingViewModel(Fake())
        val calendar = CalendarViewModel(Fake(), kept)
        rule.setContent { EnsydoTheme { Motionless(!motion) { UpcomingPlace(store(), vm, calendar, ui, {}, { _, _ -> }, onRoutine = { _, _, _ -> }) } } }
        await { count("upcoming-part-month") == 1 }
        rule.onNodeWithTag("upcoming-part-month").performClick()
        await { count("calendar-month-day") > 0 }
        rule.waitForIdle()
    }

    @androidx.compose.runtime.Composable
    private fun Motionless(on: Boolean, content: @androidx.compose.runtime.Composable () -> Unit) =
        if (on) CompositionLocalProvider(LocalMotion provides Motion(reduced = true), content = content) else content()

    /** Keeps whether the switch is put away. */
    private class Kept(var hidden: Boolean = false) : CalendarRangeStore {
        override fun range() = CalendarRange.Month
        override fun save(range: CalendarRange) = Unit
        override fun viewsHidden(read: Boolean) = hidden
        override fun saveViewsHidden(hidden: Boolean) { this.hidden = hidden }
    }

    // @feature:calendar.views
    @Test
    fun the_handle_puts_the_switch_away_in_month_and_a_tap_brings_it_back() {
        val kept = Kept()
        month(kept)
        val whole = handle()
        rule.onNodeWithTag("calendar-views-handle").assertContentDescriptionEquals("Hide the views").assertHasClickAction()
        assertTrue("a finger's size", whole.height >= 44 * rule.density.density - 1)

        // Pushed up.
        rule.onRoot().performTouchInput { swipe(whole.center, whole.center - Offset(0f, 60 * density), 200) }
        await { count("upcoming-parts") == 0 }
        await { kept.hidden }
        rule.waitForIdle()
        assertTrue("the month starts higher", handle().top < whole.top - 40 * rule.density.density)

        // A tap, as TalkBack's: back where it was.
        rule.onNodeWithTag("calendar-views-handle").assertContentDescriptionEquals("Show the views").performClick()
        await { count("upcoming-parts") == 1 }
        await { !kept.hidden }
        rule.waitForIdle()
        assertEquals(whole.top, handle().top, 1f)

        // The header's title, right above it, leaves it all of its height.
        for (end in listOf(2f, 42f)) {
            val before = count("upcoming-parts")
            val h = handle()
            rule.onRoot().performTouchInput { click(Offset(h.center.x, h.top + end * density)) }
            await { count("upcoming-parts") == 1 - before }
            rule.waitForIdle()
        }

        // And pulled down, after a tap put it away.
        rule.onNodeWithTag("calendar-views-handle").performClick()
        await { count("upcoming-parts") == 0 }
        val up = handle()
        rule.onRoot().performTouchInput { swipe(up.center, up.center + Offset(0f, 60 * density), 200) }
        await { count("upcoming-parts") == 1 }
        rule.waitForIdle()
        assertEquals(whole.top, handle().top, 1f)
    }

    // @feature:calendar.views
    @Test
    fun put_away_in_month_the_other_views_have_it_and_month_goes_without_again() {
        month(Kept(hidden = true))
        // (Its tab was tapped: the pill gets there first.)
        await { count("upcoming-parts") == 0 }
        rule.onNodeWithTag("calendar-views-handle").assertExists()

        // Tapped again, Upcoming goes on through the views: each has the switch, and no handle.
        for (view in listOf("list", "3day", "week")) {
            tapAgain()
            awaitNode("upcoming-part-$view") { it.config.getOrNull(SemanticsProperties.Selected) == true }
            rule.waitForIdle()
            assertTrue(parts().height >= 38 * rule.density.density - 1)
            assertEquals(0, count("calendar-views-handle"))
        }
        tapAgain()
        await { count("calendar-month-day") > 0 && count("upcoming-parts") == 0 }
    }

    // @feature:calendar.views
    @Test
    fun month_left_with_a_finger_on_the_handle_goes_without_the_switch_the_next_time() {
        val kept = Kept(hidden = true)
        month(kept)
        await { count("upcoming-parts") == 0 }
        val at = handle().center
        rule.onRoot().performTouchInput { down(at); repeat(3) { moveBy(Offset(0f, 8 * density)) } }
        tapAgain()
        await { count("tasks") == 1 }
        rule.onRoot().performTouchInput { up() }
        assertTrue("still as it was chosen", kept.hidden)
        for (view in listOf("3day", "week")) {
            tapAgain()
            awaitNode("upcoming-part-$view") { it.config.getOrNull(SemanticsProperties.Selected) == true }
        }
        tapAgain()
        await { count("calendar-month-day") > 0 && count("upcoming-parts") == 0 }
    }

    // @feature:calendar.views
    @Test
    fun a_tap_right_under_a_scrolled_header_reaches_no_view_out_of_sight() {
        place(store())
        await { count("upcoming-part-3day") == 1 }
        rule.onNodeWithTag("upcoming-part-3day").performClick()
        await { count("tasks") == 0 }
        rule.waitForIdle()
        val week = rule.onNodeWithTag("upcoming-part-week").fetchSemanticsNode().boundsInRoot
        // (By the header itself: there are no hours here to scroll.)
        rule.onRoot().performTouchInput { swipe(week.center, Offset(week.center.x, 4 * density), 400) }
        rule.waitForIdle()
        val button = rule.onNodeWithTag("calendar-view").fetchSemanticsNode().boundsInRoot
        val d = rule.density.density
        assertTrue("scrolled away", rule.onNodeWithTag("upcoming-part-week").fetchSemanticsNode().positionInRoot.y < week.top - 20 * d)
        for (below in listOf(16, 20, 24)) rule.onRoot().performTouchInput { click(Offset(week.center.x, button.bottom + below * d)) }
        rule.waitForIdle()
        rule.onNodeWithTag("upcoming-part-3day").assertIsSelected()
    }

    // @feature:calendar.views
    @Test
    fun without_motion_the_switch_goes_at_once() {
        month(Kept(), motion = false)
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("calendar-views-handle").performClick()
        repeat(4) { rule.mainClock.advanceTimeByFrame() }
        assertEquals(0, count("upcoming-parts"))
    }

    // @feature:calendar.views
    @Test
    fun the_pill_glides_to_the_view_chosen_and_turns_round_on_its_way() {
        val glide = TabGlide()
        var shown by mutableStateOf<CalendarRange?>(null)
        rule.setContent { EnsydoTheme { ViewSwitch(shown, glide) { shown = it } } }
        rule.waitForIdle()
        val list = glide.at()!!
        assertEquals("at its part", list, glide.parts[0])

        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("upcoming-part-month").performClick()
        told()
        rule.mainClock.advanceTimeBy(100)
        val going = glide.at()!!
        assertTrue("on its way: $going", going.x > list.x && going.x < glide.parts[3].x)
        // Another tapped meanwhile: on from there, with no jump.
        rule.onNodeWithTag("upcoming-part-list").performClick()
        told()
        rule.mainClock.advanceTimeByFrame()
        rule.mainClock.advanceTimeByFrame()
        val turned = glide.at()!!
        assertTrue("$going to $turned", turned.x > list.x && kotlin.math.abs(turned.x - going.x) < 60 * rule.density.density)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(list, glide.at())
    }

    // @feature:calendar.views
    @Test
    fun without_motion_the_pill_is_there_at_once() {
        val glide = TabGlide()
        var shown by mutableStateOf<CalendarRange?>(null)
        rule.setContent { EnsydoTheme { Motionless(true) { ViewSwitch(shown, glide) { shown = it } } } }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("upcoming-part-week").performClick()
        told()
        repeat(3) { rule.mainClock.advanceTimeByFrame() }
        assertEquals(glide.parts[2], glide.at())
    }

    /** With the clock held, a change of state reaches the composition only when it's told. */
    private fun told() = rule.runOnUiThread { Snapshot.sendApplyNotifications() }

    private fun awaitNode(tag: String, ok: (SemanticsNode) -> Boolean) = await { rule.onAllNodesWithTag(tag).fetchSemanticsNodes().singleOrNull()?.let(ok) == true }

    private fun words(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().config[SemanticsProperties.Text].joinToString { it.text }
}
