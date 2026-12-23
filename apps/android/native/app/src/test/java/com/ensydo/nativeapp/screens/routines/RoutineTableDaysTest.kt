package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.click
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The Routines table's Days (the View menu) and its days panned sideways when they don't fit (bv8xor1a). */
@Config(qualifiers = "w360dp-h800dp-xxhdpi")
class RoutineTableDaysTest : NotesComposeTest() {
    private val today = LocalDate.parse("2026-12-16")

    /** [sampleRoutines]' table as the core gives it for [choice]: that many days (Auto 14), today the last. */
    private fun table(choice: RoutinesDays): RoutinesModel {
        val n = choice.count
        val dates = (n - 1 downTo 0).map { today.minusDays(it.toLong()) }
        fun fill(r: Routine): Routine {
            val cycle = if (r.kind == "avoid") listOf("kept", "kept", "slip") else listOf("done", "missed", "done", "partial")
            return r.copy(recent = dates.mapIndexed { i, d -> RoutineDay(d.toString(), if (d == today) "open" else cycle[i % cycle.size], pie = null) })
        }
        return sampleRoutines.copy(
            groups = sampleRoutines.groups.map { g -> g.copy(routines = g.routines.map(::fill)) },
            view = RoutinesView.Table,
            today = today.toString(),
            daysChoice = choice,
            days = dates.map { DayHead(it.toString(), it.dayOfWeek.value % 7, it.dayOfMonth, it == today) },
        )
    }

    private fun show(model: RoutinesModel, onOpen: (String) -> Unit = {}, onDay: (String, String) -> Unit = { _, _ -> }) = rule.setContent {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                RoutinesContent(ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(), onDay = onDay, onOpen = onOpen)
            }
        }
    }

    /** Taps across [tag]'s first node, a quarter, half and three quarters of the way. */
    private fun tapAcross(tag: String) {
        for (f in listOf(0.25f, 0.5f, 0.75f)) rule.onAllNodesWithTag(tag)[0].performTouchInput { click(Offset(width * f, centerY)) }
        rule.waitForIdle()
    }

    /** The first row's day marks' left edges in px from the root, where they're laid, in the window or not. */
    private fun firstRowLefts(n: Int): List<Float> = (0 until n).map { rule.onAllNodesWithTag("routine-day")[it].fetchSemanticsNode().positionInRoot.x }

    @Test
    fun theDaysFitOrPanAsTheWebsTableDays() {
        // routines-days.ts tableDays at a phone's 344 dp beside the page's margins: 5 fit.
        val w = 344.dp
        assertEquals(TableDays(5, 5), tableDays(RoutinesDays.Auto, 14, w))
        assertEquals(TableDays(7, 5), tableDays(RoutinesDays.Seven, 7, w))
        assertEquals(TableDays(14, 5), tableDays(RoutinesDays.Fourteen, 14, w))
        assertEquals(TableDays(30, 5), tableDays(RoutinesDays.Thirty, 30, w))
        // Wide: Auto stops at 14, a number shows all it fits.
        assertEquals(TableDays(14, 14), tableDays(RoutinesDays.Auto, 14, 2000.dp))
        assertEquals(TableDays(30, 30), tableDays(RoutinesDays.Thirty, 30, 2000.dp))
        assertEquals(TableDays(30, 25), tableDays(RoutinesDays.Thirty, 30, 176.dp + 32.dp * 25))
        assertTrue(!TableDays(7, 7).pans && TableDays(7, 5).pans)
    }

    @Test
    fun thePanStopsAtTodayAndAtTheFirstDay() {
        val pan = DaysPan()
        pan.reach(100f, restart = true)
        pan.by(-20f)
        assertEquals(0f, pan.shift)
        pan.by(60f)
        assertEquals(60f, pan.shift)
        pan.by(500f)
        assertEquals(100f, pan.shift)
        // A wider page keeps what's still in reach; another choice starts at today.
        pan.reach(80f, restart = false)
        assertEquals(80f, pan.shift)
        pan.reach(200f, restart = true)
        assertEquals(0f, pan.shift)
    }

    // @feature:habits.table-swipe-days
    @Test
    fun theViewMenuPicksTheDaysInTable() {
        val picked = mutableListOf<RoutinesDays>()
        rule.setContent {
            EnsydoTheme {
                var days by remember { mutableStateOf(RoutinesDays.Auto) }
                var open by remember { mutableStateOf(false) }
                RoutinesContent(
                    ScreenState.Ready(table(days)),
                    remember { Chrome() },
                    rememberLazyListState(),
                    onView = { open = true },
                    viewMenu = {
                        RoutinesViewMenu(open, RoutinesView.Table, onDismiss = { open = false }, days, { picked += it; days = it }) { open = false }
                    },
                ) {}
            }
        }
        rule.onNodeWithTag("view-options").performClick()
        rule.onNodeWithTag("routines-view-days-auto").assertIsSelected()
        rule.onNodeWithTag("routines-view-days-30").performClick()
        assertEquals(listOf(RoutinesDays.Thirty), picked)
        // The menu stays open on the pick, as the web's View options do.
        rule.onNodeWithTag("routines-view-days-30").assertIsSelected()
        // Each row carries the 30 days now.
        val n = count("routine-day")
        assertTrue("$n", n > 0 && n % 30 == 0)
    }

    // @feature:habits.table-swipe-days
    @Test
    fun theViewMenuHasNoDaysOutsideTheTable() {
        rule.setContent { EnsydoTheme { RoutinesViewMenu(true, RoutinesView.Week, {}, RoutinesDays.Auto, {}) {} } }
        assertEquals(0, count("routines-view-days"))
    }

    // @feature:habits.table-swipe-days
    @Test
    fun autoShowsWhatFitsAndDoesntPan() {
        show(table(RoutinesDays.Auto))
        assertEquals(0, count("routine-days-window"))
    }

    // @feature:habits.table-swipe-days
    @Test
    fun aSwipeRightBringsEarlierDaysAndAllRowsMoveTogether() {
        val tapped = mutableListOf<String>()
        show(table(RoutinesDays.Thirty)) { _, d -> tapped += d }
        await { count("routine-day") > 0 }
        val before = firstRowLefts(30)
        val header = rule.onNodeWithTag("routine-days-head").fetchSemanticsNode().boundsInRoot
        // Today at the right edge: the last day inside the window, the first far to its left.
        assertTrue(before.last() < header.right && before.first() < header.left)
        rule.onAllNodesWithTag("routine-days-window")[0].performTouchInput {
            down(Offset(centerX, centerY))
            repeat(10) { moveBy(Offset(30f, 2f)) }
            up()
        }
        rule.waitForIdle()
        val after = firstRowLefts(30)
        assertTrue("moved right: ${before.last()} → ${after.last()}", after.last() > before.last())
        // The swipe checked nothing in.
        assertEquals(emptyList<String>(), tapped)
        // The second row moved as far as the first.
        val second = rule.onAllNodesWithTag("routine-day")[30 + 29].fetchSemanticsNode().positionInRoot.x
        assertEquals(after.last(), second, 0.5f)
    }

    // The days that don't fit lie over the name, hidden: a tap there opens the routine, it checks in no day.
    // @feature:habits.table-swipe-days
    @Test
    fun aTapOnTheNameOpensTheRoutineNotAHiddenDay() {
        val opened = mutableListOf<String>()
        val tapped = mutableListOf<String>()
        show(table(RoutinesDays.Thirty), onOpen = { opened += it }) { _, d -> tapped += d }
        await { count("routine-day") > 0 }
        tapAcross("routine-name")
        assertEquals(emptyList<String>(), tapped)
        val first = sampleRoutines.groups.first { it.routines.isNotEmpty() }.routines[0].id
        assertEquals(listOf(first, first, first), opened)
    }

    // A row without the table's pan shows all its days: none lie over its name.
    // @feature:habits.past-days
    @Test
    fun aRowWithoutAPanOpensOnItsName() {
        val r = table(RoutinesDays.Fourteen).groups.first { it.routines.isNotEmpty() }.routines[0].let { it.copy(recent = it.recent.takeLast(9)) }
        var opened = 0
        val tapped = mutableListOf<String>()
        rule.setContent { EnsydoTheme { RoutineRow(r, LocalColors.current, onDay = { tapped += it }) { opened++ } } }
        tapAcross("routine-name")
        assertEquals(emptyList<String>(), tapped)
        assertEquals(3, opened)
    }

    // @feature:habits.table-swipe-days
    @Test
    fun aVerticalSwipeScrollsThePageNotTheDays() {
        show(table(RoutinesDays.Thirty))
        await { count("routine-day") > 0 }
        val before = firstRowLefts(30).last()
        rule.onAllNodesWithTag("routine-days-window")[0].performTouchInput { swipeUp() }
        rule.waitForIdle()
        val days = rule.onAllNodesWithTag("routine-day").fetchSemanticsNodes()
        if (days.size >= 30) assertEquals(before, rule.onAllNodesWithTag("routine-day")[29].fetchSemanticsNode().positionInRoot.x, 0.5f)
    }

    // @feature:habits.table-swipe-days
    @Test
    fun talkBackMovesAWindowAtATime() {
        show(table(RoutinesDays.Fourteen))
        await { count("routine-days-window") > 0 }
        fun labels() = rule.onAllNodesWithTag("routine-days-window")[0].fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty()
        // At today: only Earlier days.
        assertEquals(listOf("Earlier days"), labels().map { it.label })
        val today = firstRowLefts(14).last()
        rule.runOnUiThread { labels().single().action() }
        rule.waitForIdle()
        assertTrue(firstRowLefts(14).last() > today)
        assertEquals(listOf("Earlier days", "Later days"), labels().map { it.label })
        rule.runOnUiThread { labels().last { it.label == "Later days" }.action() }
        rule.waitForIdle()
        assertEquals(today, firstRowLefts(14).last(), 0.5f)
    }

    // @feature:habits.table-swipe-days
    @Test
    fun days7() = picture("routines-days-7", RoutinesDays.Seven)

    // @feature:habits.table-swipe-days
    @Test
    fun days14() = picture("routines-days-14", RoutinesDays.Fourteen)

    // @feature:habits.table-swipe-days
    @Test
    fun days30() = picture("routines-days-30", RoutinesDays.Thirty, back = true)

    // @feature:habits.table-swipe-days
    @Test
    @Config(qualifiers = "w360dp-h800dp-xxhdpi", fontScale = 1.5f)
    fun days30LargeFont() = picture("routines-days-30-large-font", RoutinesDays.Thirty, back = true)

    /** The page with [choice]'s days, today at the edge, or [back] a window's worth earlier (TalkBack's move: whole columns). */
    private fun picture(name: String, choice: RoutinesDays, back: Boolean = false) {
        show(table(choice))
        await { count("routine-day") > 0 }
        if (back) {
            val earlier = rule.onAllNodesWithTag("routine-days-window")[0].fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty()
            rule.runOnUiThread { earlier.first().action() }
        }
        rule.waitForIdle()
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }
}
