package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.upcoming.ViewSwitch
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.LocalPageSearch
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.SheetSurface
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Plan mode on phones (the core's `calendar_plan`): the Plan button, its bar with To schedule's
 * count, the sheet, a task picked waiting for an hour and placed at the half hour tapped, the
 * booked hours and the free stretches in Schedule.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class PlanTest {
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

    private val placed = mutableListOf<Triple<String, String, Int?>>()

    @Test
    fun theCoresPlanIsRead() {
        val days = planDays()
        assertNull(days.days[0].plan)
        assertEquals(DayPlan(90, listOf(PlanGap(780, 1260)), true), days.days[1].plan)
        // Today's stretches move at 12:01 (the minute after the half hour).
        assertEquals(1_797_332_460_000L, days.planMovesAt)
        val plan = toSchedule()
        assertEquals(5, plan.count)
        assertEquals("2026-12-15", plan.today)
        assertEquals(PlanTask("conf", "Conference", "work", overdue = "2026-12-02", duration = 2880), plan.tasks[0])
        assertNull(plan.tasks[1].duration)
        assertNull(plan.tasks[3].overdue)
    }

    // @feature:calendar.plan-mode
    @Test
    fun aTaskPickedWaitsForAnHourAndGoesToTheHalfHourTapped() {
        val state = PlanState()
        compose.setContent { PlanDays(planDays(), CalendarRange.ThreeDays, state, onPlace = { id, d, m -> placed += Triple(id, d, m) }) }
        compose.onAllNodesWithTag("calendar-planbar").assertCountEquals(0)
        compose.onNodeWithTag("calendar-view").performClick()
        compose.onNodeWithTag("calendar-plan").performClick()
        compose.onNodeWithTag("calendar-planbar").assertIsDisplayed()
        compose.onAllNodes(hasText("5 to schedule", substring = true)).assertCountEquals(1)
        // The booked hours under each day from today, and the free stretches drawn.
        compose.onAllNodesWithTag("calendar-booked", useUnmergedTree = true).assertCountEquals(2)
        compose.onNodeWithTag("calendar-plan-open").performClick()
        compose.onAllNodesWithTag("tray-task").assertCountEquals(5)
        compose.onAllNodes(hasTestTag("tray-task") and hasText("Book flights", substring = true)).onFirst().performClick()
        compose.onNodeWithTag("calendar-placing").assertIsDisplayed()
        // Tomorrow's column, 4 h 40 min below the hours' top in sight (the grid opens at 8:30
        // less 10 dp, about 8:17, with now at 10:00): about 12:57, so the task goes there at 12:30.
        compose.onNodeWithTag("calendar-hours").performTouchInput {
            click(androidx.compose.ui.geometry.Offset(width * 5f / 6f, HOUR.toPx() * (4 + 40 / 60f)))
        }
        compose.waitForIdle()
        assertEquals(listOf(Triple("flights", "2026-12-16", 750)), placed)
        compose.onAllNodesWithTag("calendar-placing").assertCountEquals(0)
    }

    // @feature:calendar.plan-mode
    @Test
    fun thePlusMakesRoomWhilePlansBarIsUp() {
        val state = PlanState()
        val bar = mutableListOf<Boolean>()
        compose.setContent { PlanDays(planDays(), CalendarRange.ThreeDays, state, onPlanBar = { bar += it }) }
        compose.onNodeWithTag("calendar-view").performClick()
        compose.onNodeWithTag("calendar-plan").performClick()
        compose.waitForIdle()
        assertEquals(true, bar.last())
        compose.onNodeWithTag("calendar-plan-done").performClick()
        compose.waitForIdle()
        assertEquals(false, bar.last())
    }

    // @feature:calendar.plan-mode
    @Test
    fun aFreeStretchInScheduleTakesTheTaskPicked() {
        val state = PlanState(on = true)
        compose.setContent { PlanDays(planSchedule(), CalendarRange.Schedule, state, onPlace = { id, d, m -> placed += Triple(id, d, m) }) }
        compose.onAllNodesWithTag("calendar-gap").onFirst().performClick()
        compose.onNodeWithTag("calendar-plan-sheet").assertIsDisplayed()
        compose.onAllNodes(hasTestTag("tray-task") and hasText("Plan the sprint", substring = true)).onFirst().performClick()
        compose.waitForIdle()
        assertEquals(listOf(Triple("sprint", "2026-12-15", 780)), placed)
    }

    // @feature:calendar.plan-mode
    @Test
    fun talkBackPlacesATaskAtAFreeStretchOrOnADay() {
        fun stretchActions() = compose.onAllNodes(hasTestTag("calendar-day-head"), useUnmergedTree = true).fetchSemanticsNodes()
            .filter { SemanticsActions.CustomActions in it.config }
            .onEach { assertTrue("${it.config} isn't focused by TalkBack", it.talkBackFocuses()) }
            .flatMap { it.config[SemanticsActions.CustomActions] }
        val state = PlanState(on = true)
        compose.setContent { PlanDays(planDays(), CalendarRange.ThreeDays, state, onPlace = { id, d, m -> placed += Triple(id, d, m) }) }
        // Nothing waiting: a free stretch's action opens To schedule for it. Each day's are on its
        // head, a node TalkBack focuses.
        val actions = stretchActions()
        assertEquals(3, actions.size)
        compose.runOnIdle { actions.first { it.label.startsWith("Free from 1:00") || it.label.startsWith("Free from 13:00") }.action() }
        compose.onNodeWithTag("calendar-plan-sheet").assertIsDisplayed()
        compose.onAllNodes(hasTestTag("tray-task") and hasText("Book flights", substring = true)).onFirst().performClick()
        compose.waitForIdle()
        assertEquals(Triple("flights", "2026-12-15", 780), placed.last())
        // A task waiting: the action places it at the stretch's start, the day's head all day.
        state.placing = toSchedule().tasks[1]
        compose.waitForIdle()
        val place = stretchActions()
        compose.runOnIdle { place.first { it.label.startsWith("Place at") && it.label.endsWith("16") && "9:30" in it.label }.action() }
        assertEquals(Triple("sprint", "2026-12-16", 570), placed.last())
        state.placing = toSchedule().tasks[2]
        compose.onNode(hasClickLabel("Place here, all day") and hasText("16")).performClick()
        assertEquals(Triple("water", "2026-12-16", null), placed.last())
    }
}

/** The core's 3 days (14 to 16 December, today the 15th at noon) with Plan mode on (its sample). */
internal fun planDays(): CalendarDaysModel = CalendarDaysModel.parse(resource("/calendar-days.json"))

/** The core's Schedule from the 15th, Plan mode on (its sample). */
internal fun planSchedule(): CalendarDaysModel = CalendarDaysModel.parse(resource("/calendar-schedule.json"))

/** To schedule as the core writes it for the sample: three overdue tasks, then two without a date. */
internal fun toSchedule(): CalendarPlanModel = CalendarPlanModel.parse(resource("/calendar-plan.json"))

private fun resource(file: String) = JSONObject(PlanTest::class.java.getResource(file)!!.readText())

/** TalkBack can focus it, so it can offer its actions: it reads its children as one, or it's a leaf with words. */
internal fun SemanticsNode.talkBackFocuses(): Boolean =
    config.isMergingSemanticsOfDescendants ||
        children.isEmpty() && (SemanticsProperties.Text in config || SemanticsProperties.ContentDescription in config)

private fun hasClickLabel(label: String) = SemanticsMatcher("onClickLabel $label") {
    it.config.getOrNull(SemanticsActions.OnClick)?.label == label
}

/** [days] in [range] with Plan mode in [state]; a placed task to [onPlace]. */
@Composable
internal fun PlanDays(
    days: CalendarDaysModel,
    range: CalendarRange,
    state: PlanState,
    onPlace: (String, String, Int?) -> Unit = { _, _, _ -> },
    switcher: ViewSwitcher? = null,
    onPlanBar: (Boolean) -> Unit = {},
) = EnsydoTheme { CompositionLocalProvider(LocalPageSearch provides {}) {
    val plan = remember(state) { PlanUi(state, onPlace) {} }
    CalendarContent(
        rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES },
        monthOf = { ScreenState.Loading },
        range = range,
        now = { java.time.LocalTime.of(10, 0) },
        daysOf = { from -> if (from == null || from == days.from) ScreenState.Ready(days) else ScreenState.Loading },
        plan = plan,
        planOf = { ScreenState.Ready(toSchedule()) },
        switcher = switcher,
        onPlanBar = onPlanBar,
    )
} }

/** Plan mode on 3 days and in Schedule, light and dark, in app/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PlanScreenshotTest {
    // @feature:calendar.plan-mode
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = captureRoboImage("screenshots/calendar-plan-light.png") { PlanDays(planDays(), CalendarRange.ThreeDays, PlanState(on = true)) }

    // @feature:calendar.plan-mode
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = captureRoboImage("screenshots/calendar-plan-dark.png") { PlanDays(planDays(), CalendarRange.ThreeDays, PlanState(on = true)) }

    // @feature:calendar.plan-mode
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun schedule() = captureRoboImage("screenshots/calendar-plan-schedule-light.png") {
        PlanDays(planSchedule(), CalendarRange.Schedule, PlanState(on = true))
    }

    // The header's buttons on a narrow phone: search, Today, Plan and the ⋮ under a host's switch, and without one.
    /** To schedule, in its sheet. */
    // @feature:calendar.plan-mode
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun sheet() = captureRoboImage("screenshots/calendar-plan-sheet-light.png") {
        EnsydoTheme { SheetSurface { PlanSheetBody(PlanUi(PlanState(on = true), { _, _, _ -> }) {}, ScreenState.Ready(toSchedule())) } }
    }

    // @feature:calendar.plan-mode
    @Test
    @Config(qualifiers = "w360dp-h800dp-xxhdpi")
    fun narrowWithSwitch() = captureRoboImage("screenshots/calendar-plan-360-switch-light.png") {
        PlanDays(planDays(), CalendarRange.ThreeDays, PlanState(on = true), switcher = ViewSwitcher(listOf(CalendarRange.ThreeDays)) { shown, _ -> ViewSwitch(shown) {} })
    }

    // @feature:calendar.plan-mode
    @Test
    @Config(qualifiers = "w360dp-h800dp-xxhdpi")
    fun narrow() = captureRoboImage("screenshots/calendar-plan-360-light.png") {
        PlanDays(planDays(), CalendarRange.ThreeDays, PlanState(on = true))
    }
}
