package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import kotlin.math.abs
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.StateRestorationTester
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
import com.ensydo.nativeapp.notes.inSight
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
        for (f in listOf(0.25f, 0.5f, 0.75f)) rule.onAllNodes(hasTestTag(tag) and inSight)[0].performTouchInput { click(Offset(width * f, centerY)) }
        rule.waitForIdle()
    }

    /** The date [n] days before today. */
    private fun back(n: Int) = today.minusDays(n.toLong()).toString()

    /** Where the day [date]'s mark is laid in each row that composes it (in the window or not): its left edge in px from the root. */
    private fun lefts(date: String): List<Float> =
        rule.onAllNodes(SemanticsMatcher.expectValue(DayDate, date)).fetchSemanticsNodes().map { it.positionInRoot.x }

    /** [date]'s mark's left edge in the first row. */
    private fun left(date: String): Float = lefts(date).first()

    /** TalkBack's actions on the first row (its name). */
    private fun actions() = rule.onAllNodesWithTag("routine-name")[0].fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty()

    /** Runs the first row's TalkBack action [label]. */
    private fun act(label: String) {
        rule.runOnUiThread { actions().first { it.label == label }.action() }
        rule.waitForIdle()
    }

    /** Earlier days until the first day shows. */
    private fun earliest() {
        repeat(30) { if (actions().any { it.label == "Earlier days" }) act("Earlier days") }
    }

    /** The date of the day at the first row's window's right edge. */
    private fun edge(): String {
        val window = rule.onAllNodes(hasTestTag("routine-days-window") and inSight)[0].fetchSemanticsNode().boundsInRoot
        return rule.onAllNodes(SemanticsMatcher.keyIsDefined(DayDate)).fetchSemanticsNodes()
            .first { abs(it.positionInRoot.x + it.size.width - window.right) < 1f }
            .config[DayDate]
    }

    /** [table] with each group's routines [n] times over, so the page scrolls. */
    private fun long(model: RoutinesModel, n: Int = 6) =
        model.copy(groups = model.groups.map { g -> g.copy(routines = (0 until n).flatMap { k -> g.routines.map { it.copy(id = it.id + k, name = it.name + " " + k) } }) })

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
        val pan = DaysPan(10f)
        pan.reach(100f)
        pan.by(-20f)
        assertEquals(0f, pan.shift)
        pan.by(60f)
        assertEquals(60f, pan.shift)
        pan.by(500f)
        assertEquals(100f, pan.shift)
        // A wider page keeps what's still in reach.
        pan.reach(80f)
        assertEquals(80f, pan.shift)
        assertEquals(8, pan.columns(200f))
        // A window draws only as far as its own days go.
        assertEquals(30f, pan.within(30f))
        // Another density keeps the columns: 8 of 10 px are 16 of 20.
        pan.reach(200f, column = 20f)
        assertEquals(160f, pan.shift)
        // The same Days keeps the pan, another starts again at today.
        pan.pick("14")
        pan.pick("14")
        assertEquals(160f, pan.shift)
        pan.pick("30")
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
        // The rows' 30 days pan now, the 30th day back in reach.
        assertTrue(count("routine-days-window") > 0)
        earliest()
        assertTrue(lefts(back(29)).isNotEmpty())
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
        val header = rule.onNodeWithTag("routine-days-head").fetchSemanticsNode().boundsInRoot
        // Today at the right edge, inside the window.
        assertTrue(left(back(0)) in header.left..header.right)
        val before = left(back(5))
        // Four columns, less the touch slop: at any density.
        val column = with(rule.density) { COLUMN.toPx() }
        rule.onAllNodes(hasTestTag("routine-days-window") and inSight)[0].performTouchInput {
            down(Offset(centerX, centerY))
            repeat(10) { moveBy(Offset(column * 0.4f, 2f)) }
            up()
        }
        rule.waitForIdle()
        val after = left(back(5))
        assertTrue("moved right: $before → $after", after > before)
        // The swipe checked nothing in.
        assertEquals(emptyList<String>(), tapped)
        // The second row moved as far as the first.
        assertEquals(after, lefts(back(5))[1], 0.5f)
    }

    // The days that don't fit lie over the name, hidden: a tap there opens the routine, it checks in no day.
    // @feature:habits.table-swipe-days
    @Test
    fun aTapOnTheNameOpensTheRoutineNotAHiddenDay() {
        val opened = mutableListOf<String>()
        val tapped = mutableListOf<String>()
        show(table(RoutinesDays.Thirty), onOpen = { opened += it }) { _, d -> tapped += d }
        await { count("routine-day") > 0 }
        // The first day that doesn't fit: laid out just left of the window, under the name.
        val shown = tableDays(RoutinesDays.Thirty, 30, 344.dp).shown
        val window = rule.onAllNodes(hasTestTag("routine-days-window") and inSight)[0].fetchSemanticsNode().boundsInRoot
        val name = rule.onAllNodes(hasTestTag("routine-name") and inSight)[0].fetchSemanticsNode().boundsInRoot
        val hidden = rule.onAllNodes(SemanticsMatcher.expectValue(DayDate, back(shown))).fetchSemanticsNodes().first()
        val at = hidden.positionInRoot + Offset(hidden.size.width / 2f, hidden.size.height / 2f)
        assertTrue("$at, window $window, name $name", at.x < window.left && name.contains(at))
        rule.onRoot().performTouchInput { click(at) }
        rule.waitForIdle()
        assertEquals(emptyList<String>(), tapped)
        assertEquals(listOf(sampleRoutines.groups.first { it.routines.isNotEmpty() }.routines[0].id), opened)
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
        lateinit var list: LazyListState
        rule.setContent {
            EnsydoTheme {
                list = rememberLazyListState()
                RoutinesContent(ScreenState.Ready(long(table(RoutinesDays.Thirty))), remember { Chrome() }, list) {}
            }
        }
        await { count("routine-day") > 0 }
        val today = left(back(0))
        val row = hasTestTag("routine") and hasAnyDescendant(hasText("Snacks 1"))
        rule.onNode(hasTestTag("routine-days-window") and inSight and hasAnyAncestor(row)).performTouchInput { swipeUp(startY = centerY, endY = centerY - 300f) }
        rule.waitForIdle()
        // The page scrolled…
        assertTrue("${list.firstVisibleItemIndex} ${list.firstVisibleItemScrollOffset}", list.firstVisibleItemIndex > 0 || list.firstVisibleItemScrollOffset > 0)
        // …and the days stayed at today, in every row still shown.
        val now = lefts(back(0))
        assertTrue(now.isNotEmpty())
        for (x in now) assertEquals(today, x, 0.5f)
    }

    // @feature:habits.table-swipe-days
    @Test
    fun talkBackMovesAWindowAtATime() {
        show(table(RoutinesDays.Fourteen))
        await { count("routine-days-window") > 0 }
        // On the row's name: a node TalkBack stops on (it opens the routine and speaks as one).
        val name = rule.onAllNodesWithTag("routine-name")[0].fetchSemanticsNode().config
        assertTrue(name.contains(SemanticsActions.OnClick) && name.isMergingSemanticsOfDescendants)
        // At today: only Earlier days, and the row's own action after them.
        assertEquals(listOf("Earlier days", "Add a routine below"), actions().map { it.label })
        val day = left(back(5))
        act("Earlier days")
        assertTrue(left(back(5)) > day)
        assertEquals(listOf("Earlier days", "Later days", "Add a routine below"), actions().map { it.label })
        act("Later days")
        assertEquals(day, left(back(5)), 0.5f)
    }

    // Before the page sets a new reach (another Days, a new width), a window draws no further than its own days.
    // @feature:habits.table-swipe-days
    @Test
    fun aWindowNeverDrawsPastItsDays() {
        val column = with(rule.density) { COLUMN.toPx() }
        // A pan 25 columns back (Days 30's), its reach not set to these 7 days yet.
        val pan = DaysPan(column, 25 * column)
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.width(360.dp), contentAlignment = Alignment.CenterEnd) {
                    DaysWindow(TableDays(7, 5), pan) { back -> Box(Modifier.size(DAY).semantics { dayDate = back.toString() }) }
                }
            }
        }
        val window = rule.onNodeWithTag("routine-days-window").fetchSemanticsNode().boundsInRoot
        // The oldest of its 7 days at the window's left edge.
        assertEquals(window.left, left("6"), 0.5f)
    }

    // Another Days starts again at today.
    // @feature:habits.table-swipe-days
    @Test
    fun anotherDaysStartsAtToday() {
        var choice by mutableStateOf(RoutinesDays.Thirty)
        rule.setContent {
            EnsydoTheme { RoutinesContent(ScreenState.Ready(table(choice)), remember { Chrome() }, rememberLazyListState()) {} }
        }
        await { count("routine-days-window") > 0 }
        val today = left(back(0))
        act("Earlier days")
        assertTrue(lefts(back(0)).isEmpty())
        choice = RoutinesDays.Fourteen
        rule.waitForIdle()
        assertEquals(today, left(back(0)), 0.5f)
    }

    // A rotation keeps the days in view, at another density too; a wider page shows as many of them as still go.
    // @feature:habits.table-swipe-days
    @Test
    fun thePanStaysOverARotation() {
        val restore = StateRestorationTester(rule)
        var density by mutableStateOf<Density?>(null)
        var width by mutableStateOf(360.dp)
        restore.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalDensity provides (density ?: LocalDensity.current)) {
                    Box(Modifier.width(width)) {
                        RoutinesContent(ScreenState.Ready(table(RoutinesDays.Fourteen)), remember { Chrome() }, rememberLazyListState()) {}
                    }
                }
            }
        }
        await { count("routine-days-window") > 0 }
        act("Earlier days")
        assertEquals(back(5), edge())
        density = Density(2f)
        restore.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
        assertEquals(back(5), edge())
        // 520 dp: 10 of the 14 fit, 4 back at most.
        width = 520.dp
        restore.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
        assertEquals(back(4), edge())
    }

    // A new process restores the page loading first: the days in view come back once it's there.
    // @feature:habits.table-swipe-days
    @Test
    fun thePanOutlivesTheProcess() {
        val restore = StateRestorationTester(rule)
        val ready = ScreenState.Ready(table(RoutinesDays.Fourteen))
        var state by mutableStateOf<ScreenState<RoutinesModel>>(ready)
        restore.setContent { EnsydoTheme { RoutinesContent(state, remember { Chrome() }, rememberLazyListState()) {} } }
        await { count("routine-days-window") > 0 }
        act("Earlier days")
        state = ScreenState.Loading
        restore.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
        state = ready
        rule.waitForIdle()
        assertEquals(back(5), edge())
    }

    // Table → Week → Table shows the same days again.
    // @feature:habits.table-swipe-days
    @Test
    fun anotherViewAndBackKeepsTheDays() {
        val ready = table(RoutinesDays.Fourteen)
        var model by mutableStateOf(ready)
        rule.setContent { EnsydoTheme { RoutinesContent(ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState()) {} } }
        await { count("routine-days-window") > 0 }
        act("Earlier days")
        model = ready.copy(view = RoutinesView.Week)
        rule.waitForIdle()
        assertEquals(0, count("routine-days-window"))
        model = ready
        rule.waitForIdle()
        assertEquals(back(5), edge())
    }

    // Only the days in view and a few beside them are composed; the others as they come into view.
    // @feature:habits.table-swipe-days
    @Test
    fun onlyTheDaysInViewAreComposed() {
        show(table(RoutinesDays.Thirty))
        await { count("routine-day") > 0 }
        val rows = count("routine-name")
        assertTrue("${count("routine-day")} for $rows rows", count("routine-day") <= rows * 10)
        assertTrue(lefts(back(29)).isEmpty())
        earliest()
        assertTrue(lefts(back(29)).isNotEmpty())
        assertTrue(lefts(back(0)).isEmpty())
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
        if (back) act("Earlier days")
        rule.waitForIdle()
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }
}
