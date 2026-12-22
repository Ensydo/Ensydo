package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.upcoming.ViewSwitch
import com.ensydo.nativeapp.ui.LocalPageSearch
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
    private val compose = createComposeRule()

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
        assertEquals(DayPlan(90, listOf(PlanGap(630, 720), PlanGap(780, 1260)), true), days.days[1].plan)
        assertEquals(1_800_000_000_000L, days.planMovesAt)
        val plan = toSchedule()
        assertEquals(5, plan.count)
        assertEquals(PlanTask("t1", "Write report", "l1", overdue = "2026-12-12", duration = 90), plan.tasks[0])
        assertNull(plan.tasks[1].duration)
    }

    // @feature:calendar.plan-mode
    @Test
    fun aTaskPickedWaitsForAnHourAndGoesToTheHalfHourTapped() {
        val state = PlanState()
        compose.setContent { PlanDays(planDays(), CalendarRange.ThreeDays, state, onPlace = { id, d, m -> placed += Triple(id, d, m) }) }
        compose.onAllNodesWithTag("calendar-planbar").assertCountEquals(0)
        compose.onNodeWithTag("calendar-plan").performClick()
        compose.onNodeWithTag("calendar-planbar").assertIsDisplayed()
        compose.onAllNodes(hasText("5 to schedule", substring = true)).assertCountEquals(1)
        // The booked hours under each day from today, and the free stretches drawn.
        compose.onAllNodesWithTag("calendar-booked").assertCountEquals(2)
        compose.onNodeWithTag("calendar-plan-open").performClick()
        compose.onAllNodesWithTag("tray-task").assertCountEquals(2)
        compose.onAllNodes(hasTestTag("tray-task") and hasText("Call the bank", substring = true)).onFirst().performClick()
        compose.onNodeWithTag("calendar-placing").assertIsDisplayed()
        // Tomorrow's column, 4 h 40 min below the hours' top in sight (the grid opens at 8:30
        // less 10 dp, about 8:17, with now at 10:00): about 12:57, so the task goes there at 12:30.
        compose.onNodeWithTag("calendar-hours").performTouchInput {
            click(androidx.compose.ui.geometry.Offset(width * 5f / 6f, HOUR.toPx() * (4 + 40 / 60f)))
        }
        compose.waitForIdle()
        assertEquals(listOf(Triple("t2", "2026-12-16", 750)), placed)
        compose.onAllNodesWithTag("calendar-placing").assertCountEquals(0)
    }

    // @feature:calendar.plan-mode
    @Test
    fun aFreeStretchInScheduleTakesTheTaskPicked() {
        val state = PlanState(on = true)
        compose.setContent { PlanDays(planSchedule(), CalendarRange.Schedule, state, onPlace = { id, d, m -> placed += Triple(id, d, m) }) }
        compose.onAllNodesWithTag("calendar-gap").onFirst().performClick()
        compose.onNodeWithTag("calendar-plan-sheet").assertIsDisplayed()
        compose.onAllNodes(hasTestTag("tray-task") and hasText("Write report", substring = true)).onFirst().performClick()
        compose.waitForIdle()
        assertEquals(listOf(Triple("t1", "2026-12-15", 630)), placed)
    }
}

/** The core's 3 days (14 to 16 December, today the 15th, 10:00) with Plan mode's facts. */
internal fun planDays(): CalendarDaysModel = withPlan("/calendar-days.json") { date ->
    when (date) {
        "2026-12-15" -> plan(90, listOf(630 to 720, 780 to 1260))
        "2026-12-16" -> plan(30, listOf(480 to 540, 570 to 1260))
        else -> null
    }
}

/** The core's Schedule from the 15th with Plan mode's facts on its first three days. */
internal fun planSchedule(): CalendarDaysModel = withPlan("/calendar-schedule.json") { date ->
    when (date) {
        "2026-12-15" -> plan(90, listOf(630 to 720, 780 to 1260))
        "2026-12-16" -> plan(30, listOf(480 to 540, 570 to 1260))
        "2026-12-17" -> plan(0, listOf(480 to 1260))
        else -> null
    }
}

private fun plan(booked: Int, gaps: List<Pair<Int, Int>>, soon: Boolean = true) = JSONObject()
    .put("booked", booked)
    .put("gaps", JSONArray(gaps.map { JSONObject().put("start", it.first).put("end", it.second) }))
    .put("soon", soon)

private fun withPlan(file: String, planOf: (String) -> JSONObject?): CalendarDaysModel {
    val j = JSONObject(PlanTest::class.java.getResource(file)!!.readText())
    j.put("planMovesAt", 1_800_000_000_000L)
    val days = j.getJSONArray("days")
    for (i in 0 until days.length()) {
        val d = days.getJSONObject(i)
        planOf(d.getString("date"))?.let { d.put("plan", it) }
    }
    return CalendarDaysModel.parse(j)
}

/** To schedule as the core writes it: one overdue task, then one without a date (of five). */
internal fun toSchedule(): CalendarPlanModel = CalendarPlanModel.parse(
    JSONObject()
        .put("count", 5)
        .put(
            "tasks",
            JSONArray()
                .put(JSONObject().put("id", "t1").put("title", "Write report").put("listId", "l1").put("overdue", "2026-12-12").put("duration", 90))
                .put(JSONObject().put("id", "t2").put("title", "Call the bank").put("listId", "l1")),
        ),
)

/** [days] in [range] with Plan mode in [state]; a placed task to [onPlace]. */
@Composable
internal fun PlanDays(
    days: CalendarDaysModel,
    range: CalendarRange,
    state: PlanState,
    onPlace: (String, String, Int?) -> Unit = { _, _, _ -> },
    switcher: ViewSwitcher? = null,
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
