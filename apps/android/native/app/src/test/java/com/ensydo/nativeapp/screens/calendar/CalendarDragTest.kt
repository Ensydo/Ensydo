package com.ensydo.nativeapp.screens.calendar

import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.click
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.testing.HeldStore
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.CalendarSpot
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalWritten
import org.json.JSONObject
import org.junit.Assert.assertEquals
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A task's block on Day and 3 days, held and dragged: moved to another hour and day, or resized. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CalendarDragTest {
    private val compose = composeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, androidx.activity.ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private val days = CalendarDaysModel.parse(JSONObject(javaClass.getResource("/calendar-days.json")!!.readText()))
    private var shown by mutableStateOf(days)
    private val store = HeldStore()
    private val moves = mutableListOf<Triple<String, String, Int?>>()
    private val resizes = mutableListOf<Pair<String, Int>>()
    private val dayMoves = mutableListOf<Pair<String, String>>()
    private val adds = mutableListOf<CalendarSpot>()
    private val opens = mutableListOf<com.ensydo.nativeapp.TaskRow>()
    private val made = mutableListOf<Pair<String, String>>()
    private val lunch = CalendarEventModel.parse(JSONObject(javaClass.getResource("/calendar-event.json")!!.readText()))

    private fun show() = compose.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalWritten provides store::written) {
                CalendarContent(
                    rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES },
                    monthOf = { ScreenState.Loading },
                    range = CalendarRange.ThreeDays,
                    now = { java.time.LocalTime.of(8, 0) },
                    // Only the middle page (today's run): the pages either side would draw the same blocks.
                    daysOf = { from -> if (from == null || from == days.from) ScreenState.Ready(shown) else ScreenState.Loading },
                    onMove = { id, date, minute -> moves += Triple(id, date, minute) },
                    onResize = { id, end -> resizes += id to end },
                    onMoveDay = { id, date -> dayMoves += id to date },
                    onAdd = { adds += it },
                    onOpen = { opens += it },
                    eventOf = { key -> if (key == lunch.key) ScreenState.Ready(lunch) else ScreenState.Missing },
                    onMakeTask = { key, untitled -> made += key to untitled },
                )
            }
        }
    }

    /** The fixture's one task block, "Release" at 9:00 to 9:30. */
    private fun release() = compose.onAllNodes(hasTestTag("calendar-block") and hasText("Release")).onFirst()

    private val day = days.days.indexOfFirst { d -> d.blocks.any { it.item.title == "Release" } }
    private val hour get() = with(compose.density) { HOUR.toPx() }

    // @feature:calendar.drag-move
    @Test
    fun aHeldBlockIsMovedAnHourOnAndADayOver() {
        show()
        val over = if (day + 1 < days.days.size) 1 else -1
        release().performTouchInput {
            down(Offset(width / 2f, height / 4f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            moveBy(Offset(0f, hour / 2))
            moveBy(Offset(over * width * 1.05f, hour / 2))
            up()
        }
        compose.waitForIdle()
        assertEquals(1, moves.size)
        val (id, date, minute) = moves.single()
        assertEquals("rel", id)
        assertEquals(days.days[day + over].date, date)
        // Unsnapped: the core snaps it to 10:00.
        assertEquals(10 * 60.0, minute!!.toDouble(), 2.0)
    }

    // @feature:calendar.drag-move
    @Test
    fun aHeldBottomEdgeResizesTheBlock() {
        show()
        release().performTouchInput {
            down(Offset(width / 2f, height - 2f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            moveBy(Offset(0f, hour / 2))
            moveBy(Offset(0f, hour / 2))
            up()
        }
        compose.waitForIdle()
        assertEquals(emptyList<Any>(), moves)
        val (id, end) = resizes.single()
        assertEquals("rel", id)
        assertEquals(10 * 60.0 + 30, end.toDouble(), 2.0)
    }

    private fun SemanticsNodeInteraction.actions() = fetchSemanticsNode().config.getOrElse(SemanticsActions.CustomActions) { emptyList() }

    private fun SemanticsNodeInteraction.act(label: String) {
        val action = actions().single { it.label.replace('\u202f', ' ') == label }
        compose.runOnIdle { assertTrue(action.action()) }
        compose.waitForIdle()
    }

    private fun named(date: java.time.LocalDate) =
        "${date.dayOfWeek.getDisplayName(java.time.format.TextStyle.SHORT, java.util.Locale.US)} ${date.dayOfMonth}"

    // @feature:calendar.drag-move
    @Test
    fun talkBackMovesABlockWithoutADrag() {
        show()
        val date = java.time.LocalDate.parse(days.days[day].date)
        assertEquals(
            listOf("Move to 8:00 AM", "Move to 8:45 AM", "Move to 9:15 AM", "Move to 10:00 AM") +
                listOf("Move to ${named(date.minusDays(1))}", "Move to ${named(date.plusDays(1))}", "Move to all day", "End at 9:15 AM", "End at 9:45 AM"),
            release().actions().map { it.label.replace('\u202f', ' ') },
        )
        release().act("Move to 9:15 AM")
        release().act("Move to all day")
        assertEquals(listOf(Triple("rel", "$date", 9 * 60 + 15), Triple("rel", "$date", null)), moves)
        release().act("Move to ${named(date.plusDays(1))}")
        assertEquals(listOf("rel" to "${date.plusDays(1)}"), dayMoves)
        release().act("End at 9:45 AM")
        assertEquals(listOf("rel" to 9 * 60 + 45), resizes)
        // An event isn't the app's to move.
        val events = days.days.flatMap { it.blocks }.filter { it.item.kind == ItemKind.Event }.map { it.item.title }
        assertTrue(events.isNotEmpty())
        for (title in events) assertEquals(emptyList<Any>(), compose.onAllNodes(hasTestTag("calendar-block") and hasText(title)).onFirst().actions())
    }

    // @feature:calendar.drag-move
    @Test
    fun talkBackMovesAnAllDayTask() {
        show()
        val (date, item) = days.days.firstNotNullOf { d -> d.untimed.firstOrNull { it.kind == ItemKind.Task && it.taskId != null }?.let { d.date to it } }
        val chip = compose.onAllNodes(hasText(item.title) and hasAnyAncestor(hasTestTag("calendar-all-day"))).onFirst()
        chip.act("Move to 9:00 AM")
        assertEquals(listOf(Triple(item.taskId, date, 9 * 60)), moves.toList())
        val before = java.time.LocalDate.parse(date).minusDays(1)
        chip.act("Move to ${named(before)}")
        assertEquals(listOf(item.taskId to "$before"), dayMoves.toList())
    }

    // @feature:calendar.drag-move
    @Test
    fun theTimesABlockIsOfferedStayInItsDay() {
        assertEquals(listOf(9 * 60 + 15, 10 * 60, 10 * 60 + 15, 11 * 60 + 15), timesAround(10 * 60 + 10))
        assertEquals(listOf(15, 60), timesAround(0))
        assertEquals(listOf(22 * 60 + 45, 23 * 60 + 30), timesAround(23 * 60 + 45))
        val block = days.days[day].blocks.first { it.item.title == "Release" }
        assertEquals(listOf(615), endsAround(block.copy(start = 600, end = 600, point = true)))
        assertEquals(listOf(630), endsAround(block.copy(start = 600, end = 615)))
        assertEquals(listOf(45, 75), endsAround(block.copy(start = 0, end = 60)))
        // At the quarter the core snaps to, and a quarter hour long at least.
        assertEquals(listOf(600, 615), endsAround(block.copy(start = 540, end = 610)))
        assertEquals(listOf(615, 630), endsAround(block.copy(start = 600, end = 620)))
        assertEquals(listOf(630), endsAround(block.copy(start = 605, end = 605, point = true)))
        assertEquals(listOf(615), endsAround(block.copy(start = 600, end = 605)))
        assertEquals(listOf(23 * 60 + 45), endsAround(block.copy(start = 1380, end = 1440)))
    }

    // @feature:calendar.drag-move
    @Test
    fun aTapOrAScrollMovesNothing() {
        show()
        release().performTouchInput {
            down(center)
            moveBy(Offset(0f, hour))
            up()
        }
        compose.waitForIdle()
        assertEquals(emptyList<Any>(), moves)
        assertEquals(emptyList<Any>(), resizes)
    }

    // @feature:calendar.add-task
    @Test
    fun aTapOnAnEmptyHourAddsATaskThere() {
        show()
        // Another day than Release's, at 9:40: 40 minutes under Release's top (9:00), measured from
        // the hours' part on screen (the grid opens scrolled).
        val other = if (day == 0) 1 else 0
        val nine = release().fetchSemanticsNode().boundsInRoot.top
        val hours = compose.onNodeWithTag("calendar-hours")
        val top = hours.fetchSemanticsNode().boundsInRoot.top
        hours.performTouchInput {
            click(Offset(width / days.days.size * (other + 0.5f), nine - top + hour * 40 / 60f))
        }
        compose.waitForIdle()
        val spot = adds.single()
        assertEquals(days.days[other].date, spot.date)
        // Unsnapped: the core starts it at 9:30, the half hour under the finger.
        assertEquals(9 * 60.0 + 40, spot.minute!!.toDouble(), 2.0)
    }

    /** A finger held on [node] at [at], moved by [by] in steps, then let go. */
    private fun drag(node: androidx.compose.ui.test.SemanticsNodeInteraction, at: Offset, by: Offset) = node.performTouchInput {
        down(at)
        advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
        repeat(4) { moveBy(by / 4f) }
        up()
    }

    private fun cells() = compose.onAllNodesWithTag("calendar-all-day-cell").fetchSemanticsNodes().filter { it.boundsInRoot.width > 0f }

    // @feature:calendar.drag-move
    @Test
    fun aBlockDraggedUpIntoTheAllDayRowGoesThereAllDay() {
        show()
        val block = release().fetchSemanticsNode().boundsInRoot
        val cell = cells()[day].boundsInRoot
        drag(release(), Offset(block.width / 2, 4f), Offset(0f, cell.center.y - block.top - 4f))
        compose.waitForIdle()
        assertEquals(listOf(Triple("rel", days.days[day].date, null as Int?)), moves)
    }

    // @feature:calendar.drag-move
    @Test
    fun anAllDayChipDraggedToAnHourGetsThatTime() {
        show()
        val chip = compose.onAllNodes(hasTestTag("calendar-month-item") and hasAnyDescendant(hasText("Plan the sprint")), useUnmergedTree = true).onFirst()
        val from = chip.fetchSemanticsNode().boundsInRoot
        val nine = release().fetchSemanticsNode().boundsInRoot
        // Onto Release's column, a quarter hour under its top (9:00): the chip's top goes where the finger is.
        drag(chip, Offset(4f, from.height / 2), Offset(nine.left + 4f - (from.left + 4f), nine.top + hour / 4 - from.center.y))
        compose.waitForIdle()
        val (id, date, minute) = moves.single()
        assertEquals("sprint", id)
        assertEquals(days.days[day].date, date)
        assertEquals(9 * 60.0 + 15, minute!!.toDouble(), 3.0)
    }

    // @feature:calendar.add-task
    @Test
    fun anEmptyHourHeldAndDraggedDownAddsATaskThatLong() {
        show()
        val other = if (day == 0) 1 else 0
        val nine = release().fetchSemanticsNode().boundsInRoot.top
        val hours = compose.onNodeWithTag("calendar-hours")
        val top = hours.fetchSemanticsNode().boundsInRoot.top
        val x = hours.fetchSemanticsNode().size.width / days.days.size * (other + 0.5f)
        drag(hours, Offset(x, nine - top + hour * 40 / 60f), Offset(0f, hour))
        compose.waitForIdle()
        val spot = adds.single()
        assertEquals(days.days[other].date, spot.date)
        // Unsnapped, from 9:40 to 10:40: the core makes it 9:30 to 11:00 (`new_length`: the end
        // snapped to 10:45, then the quarter hour it's in).
        assertEquals(9 * 60.0 + 40, spot.minute!!.toDouble(), 2.0)
        assertEquals(10 * 60.0 + 40, spot.end!!.toDouble(), 2.0)
    }

    // @feature:calendar.add-task
    @Test
    fun aTapOnADaysAllDayRowAddsATaskThatDay() {
        show()
        // Wednesday's row has nothing in it.
        val empty = days.days.indexOfFirst { it.untimed.isEmpty() }
        val cell = cells()[empty].boundsInRoot
        compose.onNodeWithTag("calendar-days").performTouchInput {
            click(Offset(cell.center.x, cell.center.y) - compose.onNodeWithTag("calendar-days").fetchSemanticsNode().boundsInRoot.topLeft)
        }
        compose.waitForIdle()
        assertEquals(listOf(CalendarSpot(days.days[empty].date, null)), adds)
    }

    // @feature:calendar.add-task
    @Test
    fun aTapOnABlockAddsNothing() {
        show()
        release().performTouchInput { click(center) }
        compose.waitForIdle()
        assertEquals(emptyList<Any>(), adds)
    }

    // @feature:calendar.views
    @Test
    fun aTapOnATasksBlockOpensItsCardInItsList() {
        show()
        release().performTouchInput { click(center) }
        compose.waitForIdle()
        val task = days.days[day].blocks.first { it.item.title == "Release" }.item
        assertEquals(listOf(com.ensydo.nativeapp.TaskRow(task.taskId!!, "Release", false, task.listId)), opens)
        assertEquals("work", task.listId)
    }

    // @feature:calendar.events
    @Test
    fun aTapOnAnEventsBlockOpensItsDetailsNotACard() {
        show()
        compose.onAllNodes(hasTestTag("calendar-block") and hasText(lunch.title)).onFirst()
            .performTouchInput { click(center) }
        compose.waitForIdle()
        assertEquals(emptyList<Any>(), opens + adds)
        compose.onNodeWithTag("event-details", useUnmergedTree = true).assertExists()
        compose.onNodeWithTag("event-facts", useUnmergedTree = true).assertTextEquals("Team · Read-only · Tentative")
        compose.onNodeWithTag("event-link", useUnmergedTree = true).assertExists()
    }

    // @feature:calendar.events
    @Test
    fun anEventsGuestsUnfoldAndItBecomesATask() {
        show()
        compose.onAllNodes(hasTestTag("calendar-block") and hasText(lunch.title)).onFirst()
            .performTouchInput { click(center) }
        compose.waitForIdle()
        // Who's invited, folded: the organizer, one more and the answers.
        compose.onNodeWithTag("event-guests", useUnmergedTree = true).assertExists()
        compose.onAllNodesWithTag("event-guest", useUnmergedTree = true).assertCountEquals(0)
        compose.onNodeWithTag("event-guests", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        compose.onAllNodesWithTag("event-guest", useUnmergedTree = true).assertCountEquals(2)
        compose.onNodeWithTag("event-attachment", useUnmergedTree = true).assertExists()
        compose.onNodeWithTag("event-make-task", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        assertEquals(listOf(lunch.key to "Untitled"), made)
        compose.onNodeWithTag("event-details", useUnmergedTree = true).assertDoesNotExist()
    }

    // @feature:calendar.views
    @Test
    fun todaysColumnHasTheNowLine() {
        show()
        compose.onAllNodesWithTag("calendar-now", useUnmergedTree = true).assertCountEquals(1)
    }

    // @feature:calendar.views
    @Test
    fun theSchedulesRowsAreFingerSizedSayTheirTimesAndTickTasks() {
        val ticked = mutableListOf<Pair<String, Boolean>>()
        compose.setContent {
            EnsydoTheme {
                androidx.compose.runtime.CompositionLocalProvider(LocalCheckTask provides { id, done -> ticked += id to done }) {
                    Schedule(days, 0.dp)
                }
            }
        }
        val rows = compose.onAllNodesWithTag("calendar-schedule-row", useUnmergedTree = true).fetchSemanticsNodes()
        val min = with(compose.density) { 44.dp.toPx() }
        assertTrue(rows.isNotEmpty() && rows.all { it.size.height >= min - 0.5f })
        // An event says its times; a task its length.
        compose.onAllNodesWithText("–", substring = true, useUnmergedTree = true).assertCountEquals(2)
        compose.onAllNodesWithText("30 min", useUnmergedTree = true).assertCountEquals(1)
        // Tasks have their checkbox (Plan the sprint, Review PR, Call mom, Release); a tap ticks it.
        compose.onAllNodesWithTag("calendar-schedule-check", useUnmergedTree = true).assertCountEquals(4)
        compose.onAllNodesWithTag("calendar-schedule-check", useUnmergedTree = true).onFirst().performClick()
        assertEquals(1, ticked.size)
        assertTrue(ticked.single().second)
    }

    /** TalkBack hears a checkbox with its state; a finger has 48 dp around its 20 dp box. */
    // @feature:calendar.views
    @Test
    fun theSchedulesCheckboxSaysItsStateAndIsFingerSized() {
        compose.setContent { EnsydoTheme { Schedule(days, 0.dp) } }
        val checks = compose.onAllNodesWithTag("calendar-schedule-check", useUnmergedTree = true).fetchSemanticsNodes()
        val min = with(compose.density) { CHECK_TARGET.toPx() }
        assertTrue(checks.isNotEmpty())
        for (check in checks) {
            assertEquals(androidx.compose.ui.semantics.Role.Checkbox, check.config[androidx.compose.ui.semantics.SemanticsProperties.Role])
            assertTrue(check.config.contains(androidx.compose.ui.semantics.SemanticsProperties.ToggleableState))
            assertTrue("a ${check.size} px checkbox", check.size.width >= min - 0.5f && check.size.height >= min - 0.5f)
        }
    }

    /** Past midnight the run's today is yesterday until the core's next days: no line across it. */
    // @feature:calendar.views
    @Test
    fun theNowLineGoesAtMidnightUntilTheNextDaysCome() {
        var time = java.time.LocalTime.of(23, 59)
        compose.mainClock.autoAdvance = false
        compose.setContent { EnsydoTheme { DaysGrid(days, 0.dp, { time }) } }
        compose.mainClock.advanceTimeByFrame()
        assertEquals(1, compose.onAllNodesWithTag("calendar-now", useUnmergedTree = true).fetchSemanticsNodes().size)
        time = java.time.LocalTime.of(0, 0)
        compose.mainClock.advanceTimeBy(61_000L)
        assertEquals(0, compose.onAllNodesWithTag("calendar-now", useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    /** A block or an all-day chip held and let go where it was: nothing written (no 10:10 → 10:15). */
    // @feature:calendar.drag-move
    @Test
    fun aHoldLetGoWithoutMovingWritesNothing() {
        show()
        drag(release(), Offset(20f, 6f), Offset.Zero)
        drag(release(), Offset(20f, release().fetchSemanticsNode().size.height - 2f), Offset.Zero)
        val chip = compose.onAllNodes(hasTestTag("calendar-month-item") and hasAnyDescendant(hasText("Plan the sprint")), useUnmergedTree = true).onFirst()
        drag(chip, Offset(4f, 4f), Offset.Zero)
        compose.waitForIdle()
        assertEquals(emptyList<Any>(), moves)
        assertEquals(emptyList<Any>(), resizes)
    }

    /** Let go over the days' names, above the all-day row: no day there, nothing moved. */
    // @feature:calendar.drag-move
    @Test
    fun aBlockLetGoOutsideTheGridMovesNothing() {
        show()
        val block = release().fetchSemanticsNode().boundsInRoot
        val top = compose.onNodeWithTag("calendar-days").fetchSemanticsNode().boundsInRoot.top
        drag(release(), Offset(block.width / 2, 4f), Offset(0f, top + 4f - block.top - 4f))
        compose.waitForIdle()
        assertEquals(emptyList<Any>(), moves)
        assertEquals(emptyList<Any>(), resizes)
    }

    private val month = CalendarModel.parse(JSONObject(javaClass.getResource("/calendar-month.json")!!.readText()))

    private fun showMonth(model: () -> CalendarModel, moved: MutableList<Pair<String, String>>) = compose.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalWritten provides store::written) {
                CalendarContent(
                    rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES },
                    monthOf = { m -> if (m == null) ScreenState.Ready(model()) else ScreenState.Loading },
                    range = CalendarRange.Month,
                    onMoveDay = { id, date -> moved += id to date },
                )
            }
        }
    }

    private fun monthChip(title: String) = compose.onAllNodes(hasTestTag("calendar-month-item") and hasAnyDescendant(hasText(title)), useUnmergedTree = true).onFirst()

    private fun weeks() = compose.onAllNodesWithTag("calendar-month-week").fetchSemanticsNodes().filter { it.boundsInRoot.width > 0f }.map { it.boundsInRoot }

    /** The day's chips change while one is held (sync, the core): the one held is still the one moved. */
    // @feature:calendar.drag-move
    @Test
    fun aMonthsChipHeldWhileItsDayChangesIsStillTheOneMoved() {
        var model by androidx.compose.runtime.mutableStateOf(month)
        val moved = mutableListOf<Pair<String, String>>()
        showMonth({ model }, moved)
        val chip = monthChip("Call mom")
        val b = chip.fetchSemanticsNode().boundsInRoot
        val step = Offset(weeks().first().width / 7 / 4, 0f)
        chip.performTouchInput {
            down(Offset(b.width / 2, b.height / 2))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            moveBy(step)
            moveBy(step)
        }
        // Review PR, above it on the 15th, is gone: Call mom's chip is the day's first now.
        model = month.copy(
            weeks = month.weeks.map { w -> w.copy(days = w.days.map { d -> d.copy(items = d.items.filter { it.key != "pr" }) }) },
        )
        compose.waitForIdle()
        compose.onAllNodesWithTag("calendar-month-day").onFirst().performTouchInput {
            moveBy(step)
            moveBy(step)
            up()
        }
        compose.waitForIdle()
        assertEquals(listOf("mom" to "2026-12-16"), moved)
    }

    /** Let go on its own day or over the weekday names: nothing moved. */
    // @feature:calendar.drag-move
    @Test
    fun aMonthsChipLetGoOnItsDayOrOutsideMovesNothing() {
        val moved = mutableListOf<Pair<String, String>>()
        showMonth({ month }, moved)
        val b = monthChip("Buy gifts").fetchSemanticsNode().boundsInRoot
        // A little way, still on the 19th; then up past the first week, onto the weekday names.
        drag(monthChip("Buy gifts"), Offset(b.width / 2, b.height / 2), Offset(b.width / 4, 0f))
        drag(monthChip("Buy gifts"), Offset(b.width / 2, b.height / 2), Offset(0f, weeks().minOf { it.top } - 6f - b.center.y))
        compose.waitForIdle()
        assertEquals(emptyList<Any>(), moved)
    }

    /** A month's task chip held and dragged a day on: moved there, its time kept (the core's `keep`). */
    // @feature:calendar.drag-move
    @Test
    fun aMonthsChipDraggedToAnotherDayGoesThere() {
        val month = CalendarModel.parse(JSONObject(javaClass.getResource("/calendar-month.json")!!.readText()))
        val moved = mutableListOf<Pair<String, String>>()
        compose.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalWritten provides store::written) {
                    CalendarContent(
                        rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES },
                        monthOf = { m -> if (m == null) ScreenState.Ready(month) else ScreenState.Loading },
                        range = CalendarRange.Month,
                        onMoveDay = { id, date -> moved += id to date },
                    )
                }
            }
        }
        val chip = compose.onAllNodes(hasTestTag("calendar-month-item") and hasAnyDescendant(hasText("Buy gifts")), useUnmergedTree = true).onFirst()
        val b = chip.fetchSemanticsNode().boundsInRoot
        // Saturday the 19th to Sunday the 20th: a seventh of the width on.
        val week = compose.onAllNodesWithTag("calendar-month-week").fetchSemanticsNodes().first { it.boundsInRoot.width > 0f }.boundsInRoot
        drag(chip, Offset(b.width / 2, b.height / 2), Offset(week.width / 7, 0f))
        compose.waitForIdle()
        assertEquals(listOf("gifts" to "2026-12-20"), moved)
        // (No new model comes here: a moment after the store answered, the copy goes.)
        compose.mainClock.advanceTimeBy(2_000)
        compose.waitForIdle()
        compose.onAllNodesWithTag("calendar-lifted").assertCountEquals(0)
    }

    /** Three seconds of the store held back, then its answer. */
    private fun threeSeconds() {
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(3_000)
        compose.waitForIdle()
    }

    private fun lifted() = compose.onAllNodesWithTag("calendar-lifted").fetchSemanticsNodes().size

    /** A store that takes 3 seconds to write the move: the block stays at its new hour, and is there after (8nq2R9Xq). */
    // @feature:calendar.drag-move
    @Test
    fun aDroppedBlockStaysUntilASlowStoreHasIt() {
        store.hold()
        show()
        // Its title, as drawn: the block's own node is its place without the finger's way.
        fun box() = compose.onAllNodes(hasText("Release") and hasAnyAncestor(hasTestTag("calendar-block")), useUnmergedTree = true).onFirst().fetchSemanticsNode().boundsInRoot
        val was = box()
        release().performTouchInput {
            down(Offset(width / 2f, height / 4f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            repeat(4) { moveBy(Offset(0f, hour / 4)) }
            up()
        }
        threeSeconds()
        assertEquals(1, moves.size)
        assertEquals("jumped back", was.top + hour, box().top, 3f)
        store.answer()
        shown = days.copy(
            days = days.days.map { d -> d.copy(blocks = d.blocks.map { if (it.item.title == "Release") it.copy(start = it.start + 60, end = it.end + 60) else it }) },
        )
        threeSeconds()
        assertEquals(was.top + hour, box().top, 3f)
    }

    /** An all-day chip too: its copy stays where it was let go until the core's days have it there. */
    // @feature:calendar.drag-move
    @Test
    fun aDroppedAllDayChipStaysUntilASlowStoreHasIt() {
        store.hold()
        show()
        val chip = compose.onAllNodes(hasTestTag("calendar-month-item") and hasAnyDescendant(hasText("Plan the sprint")), useUnmergedTree = true).onFirst()
        val from = chip.fetchSemanticsNode().boundsInRoot
        val nine = release().fetchSemanticsNode().boundsInRoot
        drag(chip, Offset(4f, from.height / 2), Offset(nine.left - from.left, nine.top + hour / 4 - from.center.y))
        threeSeconds()
        assertEquals("sprint", moves.single().first)
        assertEquals("the copy waits for the store", 1, lifted())
        // Let go on the hours, it scrolls with them.
        fun copy() = compose.onNodeWithTag("calendar-lifted").fetchSemanticsNode().positionInRoot.y
        fun block() = release().fetchSemanticsNode().positionInRoot.y
        val (copyWas, blockWas) = copy() to block()
        compose.onAllNodes(hasScrollAction() and hasAnyDescendant(hasTestTag("calendar-hours"))).onLast().performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 50f) }
        compose.waitForIdle()
        assertTrue("the hours scrolled", block() < blockWas - 30)
        assertEquals(blockWas - block(), copyWas - copy(), 1.5f)
        // Its hour scrolled out of sight, nothing of it is left over the hours to take a touch.
        fun scroll(by: Float) {
            compose.onAllNodes(hasScrollAction() and hasAnyDescendant(hasTestTag("calendar-hours"))).onLast().performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
            compose.waitForIdle()
        }
        val was = block()
        scroll(5_000f)
        assertEquals(0, lifted())
        scroll(block() - was)
        assertEquals(1, lifted())
        store.answer()
        shown = days.copy(days = days.days.map { d -> d.copy(untimed = d.untimed.filter { it.title != "Plan the sprint" }) })
        compose.waitForIdle()
        assertEquals(0, lifted())
    }

    // @feature:calendar.drag-move
    @Test
    fun aMonthsDroppedChipStaysUntilASlowStoreHasIt() {
        store.hold()
        var model by mutableStateOf(month)
        val moved = mutableListOf<Pair<String, String>>()
        showMonth({ model }, moved)
        val b = monthChip("Buy gifts").fetchSemanticsNode().boundsInRoot
        drag(monthChip("Buy gifts"), Offset(b.width / 2, b.height / 2), Offset(weeks().first().width / 7, 0f))
        threeSeconds()
        assertEquals(listOf("gifts" to "2026-12-20"), moved)
        assertEquals("the copy waits for the store", 1, lifted())
        store.answer()
        model = month.copy(weeks = month.weeks.map { w -> w.copy(days = w.days.map { d -> d.copy(items = d.items.filter { it.title != "Buy gifts" }) }) })
        compose.waitForIdle()
        assertEquals(0, lifted())
    }
}
