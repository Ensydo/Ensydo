package com.ensydo.nativeapp.screens.upcoming

import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Recomposer
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.calendar.CALENDAR_CENTRE
import com.ensydo.nativeapp.screens.calendar.CALENDAR_PAGES
import com.ensydo.nativeapp.screens.calendar.CalendarContent
import com.ensydo.nativeapp.screens.calendar.CalendarDaysModel
import com.ensydo.nativeapp.screens.calendar.CalendarModel
import com.ensydo.nativeapp.screens.calendar.CalendarRange
import com.ensydo.nativeapp.screens.calendar.ViewSwitcher
import com.ensydo.nativeapp.screens.routines.CategoryMenus
import com.ensydo.nativeapp.screens.routines.RoutinesContent
import com.ensydo.nativeapp.screens.routines.sampleRoutines
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.LocalPageSearch
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * The owner's header (o3HRW6TE) on Upcoming's views and Routines: their controls are on it at the
 * very top only, a finger scrolls it into the island (D) or away (E), under a status bar of 32 dp.
 */
class HeaderPagesScreenshotTest : NotesComposeTest() {
    private fun json(name: String) = JSONObject(javaClass.getResource("/$name")!!.readText())

    /** [content] under [look], pictured at rest and with a finger up by each of [drags] (dp), one after the other. */
    private fun shots(name: String, look: String, vararg drags: Pair<String, Int>, dev: Set<String> = emptySet(), content: @Composable () -> Unit) {
        lateinit var view: View
        rule.setContent {
            view = LocalView.current
            CompositionLocalProvider(LocalDev provides DevState(on = dev + "list-header=$look"), LocalPageSearch provides {}) {
                EnsydoTheme { Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { content() } }
            }
        }
        rule.runOnIdle {
            val bar = Insets.of(0, with(rule.density) { 32 * density }.toInt(), 0, 0)
            ViewCompat.dispatchApplyWindowInsets(view, WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.statusBars(), bar).build())
        }
        rule.waitForIdle()
        rule.onRoot().captureRoboImage("screenshots/head-$name.png")
        for ((step, by) in drags) {
            drag(-by)
            rule.onRoot().captureRoboImage("screenshots/head-$name-$step.png")
        }
    }

    /** A slow finger on the page's middle, down by [dp], with no fling after it. */
    private fun drag(dp: Int) {
        rule.onRoot().performTouchInput {
            down(center)
            moveBy(Offset(0f, if (dp < 0) -viewConfiguration.touchSlop else viewConfiguration.touchSlop))
            repeat(10) { moveBy(Offset(0f, dp * density / 10), 50) }
            advanceEventTime(500)
            up()
        }
        rule.waitForIdle()
    }

    @Composable
    private fun Calendar(range: CalendarRange, onRange: (CalendarRange) -> Unit = {}) {
        val month = remember { CalendarModel.parse(json("calendar-month.json")) }
        val days = remember { CalendarDaysModel.parse(json("calendar-days.json")) }
        CalendarContent(
            rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES },
            monthOf = { ScreenState.Ready(month) },
            range = range,
            onRange = onRange,
            now = { java.time.LocalTime.of(10, 0) },
            daysOf = { ScreenState.Ready(days) },
            switcher = remember { ViewSwitcher(listOf(CalendarRange.Month)) { shown, _ -> ViewSwitch(shown) {} } },
        )
    }

    @Composable
    private fun Upcoming() = UpcomingContent(
        ScreenState.Ready(StripFixture.upcoming), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> },
        onView = {}, switcher = { ViewSwitch(null) {} }, strip = remember { StripFixture.source() },
    )

    @Composable
    private fun Routines() = RoutinesContent(
        ScreenState.Ready(remember { sampleRoutines.copy(total = 6) }), remember { Chrome() }, rememberLazyListState(),
        onView = {}, onLayers = {}, categories = remember { CategoryMenus {} },
    ) {}

    // @feature:calendar.views
    @Test
    @Config(qualifiers = PHONE)
    fun three_days_turn_into_the_island_and_the_controls_come_back_with_today() {
        shots("3day-d-light", "D", "half" to 25, "scrolled" to 235) { Calendar(CalendarRange.ThreeDays) }
        rule.onNodeWithTag("upcoming-parts").assertIsNotDisplayed()
        rule.onNodeWithTag("calendar-today").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("upcoming-parts").assertIsDisplayed()
    }

    /** The header and the hours go by layout and drawing alone. */
    // @feature:calendar.views
    @Test
    @Config(qualifiers = PHONE)
    fun scrolling_the_hours_recomposes_nothing() {
        shots("3day-d-light", "D") { Calendar(CalendarRange.ThreeDays) }
        fun changes() = Recomposer.runningRecomposers.value.sumOf { it.changeCount }
        rule.onRoot().performTouchInput {
            down(center)
            moveBy(Offset(0f, -viewConfiguration.touchSlop - 1f))
        }
        rule.waitForIdle()
        val steps = (1..40).filter {
            val before = changes()
            rule.onRoot().performTouchInput { moveBy(Offset(0f, -5 * density), 16) }
            rule.waitForIdle()
            changes() != before
        }
        rule.onRoot().performTouchInput { up() }
        println("RECOMPOSED $steps")
        // (The island's own parts once.)
        assertTrue("steps $steps of 40 recomposed", steps.size <= 4)
    }

    @Test
    @Config(qualifiers = NIGHT)
    fun threeDaysDark() = shots("3day-d-dark", "D", "scrolled" to 260) { Calendar(CalendarRange.ThreeDays) }

    // @feature:calendar.views
    @Test
    @Config(qualifiers = PHONE)
    fun three_days_scroll_the_header_away() {
        // (Of the page that shows, not of those beside it.)
        val hour = { rule.onAllNodesWithTag("calendar-hour-label").fetchSemanticsNodes().filter { it.positionInRoot.x >= 0 }[12].let { it.positionInRoot.y / it.layoutInfo.density.density } }
        shots("3day-e-light", "E") { Calendar(CalendarRange.ThreeDays) }
        val before = hour()
        drag(-260)
        rule.onRoot().captureRoboImage("screenshots/head-3day-e-light-scrolled.png")
        // As far as the finger went, though the page went along with it.
        assertEquals(260f, before - hour(), 1f)
        rule.onNodeWithTag("upcoming-parts").assertIsNotDisplayed()
    }

    @Test
    @Config(qualifiers = PHONE)
    fun threeDaysStays() = shots("3day-f-light", "F", "scrolled" to 260) { Calendar(CalendarRange.ThreeDays) }

    /** The header's lower edge straight across the screen. */
    @Test
    @Config(qualifiers = "de-$NIGHT")
    fun threeDaysStraight() = shots("3day-straight-dark", "F", "scrolled" to 260, dev = setOf("list-header-through=E")) { Calendar(CalendarRange.ThreeDays) }

    @Test
    @Config(qualifiers = PHONE)
    fun routinesLargeTitle() = shots("routines-title-40", "E", dev = setOf("list-header-title=40")) { Routines() }

    @Test
    @Config(qualifiers = "de-$NIGHT")
    fun threeDaysLargeTitle() = shots("3day-title-40", "D", "scrolled" to 260, dev = setOf("list-header-title=40")) { Calendar(CalendarRange.ThreeDays) }

    @Test
    @Config(qualifiers = PHONE)
    fun routinesStraight() = shots("routines-straight-light", "F", dev = setOf("list-header-through=E")) { Routines() }

    @Test
    @Config(qualifiers = PHONE)
    fun threeDaysFlat() = shots("3day-a-light", "A", "scrolled" to 260) { Calendar(CalendarRange.ThreeDays) }

    @Test
    @Config(qualifiers = PHONE)
    fun weekLight() = shots("week-d-light", "D", "scrolled" to 260) { Calendar(CalendarRange.Week) }

    @Test
    @Config(qualifiers = PHONE)
    fun weekAway() = shots("week-e-light", "E", "scrolled" to 260) { Calendar(CalendarRange.Week) }

    /** Nothing to scroll in the month: its header stays whole. */
    // @feature:calendar.views
    @Test
    @Config(qualifiers = PHONE)
    fun the_months_header_stays_whole() {
        shots("month-d-light", "D") { Calendar(CalendarRange.Month) }
        drag(-260)
        rule.onNodeWithTag("upcoming-parts").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = NIGHT)
    fun monthDark() = shots("month-d-dark", "D") { Calendar(CalendarRange.Month) }

    @Test
    @Config(qualifiers = PHONE)
    fun monthAway() = shots("month-e-light", "E") { Calendar(CalendarRange.Month) }

    /** A narrow phone in German with large text: the title, the buttons and the switch fit. */
    @Test
    @Config(qualifiers = "de-w360dp-h740dp-xxhdpi", fontScale = 1.5f)
    fun threeDaysNarrow() = shots("3day-d-narrow", "D", "scrolled" to 300) { Calendar(CalendarRange.ThreeDays) }

    // @feature:views.upcoming
    @Test
    @Config(qualifiers = PHONE)
    fun upcoming_has_its_controls_at_the_very_top_only() {
        shots("upcoming-d-light", "D", "half" to 60, "scrolled" to 260) { Upcoming() }
        rule.onNodeWithTag("upcoming-parts").assertIsNotDisplayed()
    }

    @Test
    @Config(qualifiers = NIGHT)
    fun upcomingDark() = shots("upcoming-d-dark", "D", "scrolled" to 320) { Upcoming() }

    @Test
    @Config(qualifiers = PHONE)
    fun upcomingAway() = shots("upcoming-e-light", "E", "scrolled" to 320) { Upcoming() }

    @Test
    @Config(qualifiers = PHONE)
    fun routinesLight() = shots("routines-d-light", "D", "scrolled" to 260) { Routines() }

    @Test
    @Config(qualifiers = NIGHT)
    fun routinesDark() = shots("routines-d-dark", "D", "scrolled" to 260) { Routines() }

    @Test
    @Config(qualifiers = PHONE)
    fun routinesAway() = shots("routines-e-light", "E", "scrolled" to 260) { Routines() }

    private companion object {
        const val PHONE = "w412dp-h800dp-xxhdpi"
        const val NIGHT = "w412dp-h800dp-night-xxhdpi"
    }
}
