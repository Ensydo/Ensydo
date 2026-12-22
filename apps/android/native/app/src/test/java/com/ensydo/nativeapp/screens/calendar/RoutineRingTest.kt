package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.screens.ScreenState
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
 * A day's routines as one ring on 3 days (the core's `calendar_rings`): the days up to today have
 * one, its list names each routine with how the day went, and a tap checks one in.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class RoutineRingTest {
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

    private val days = ringDays()
    private val taps = mutableListOf<Triple<String, String, Boolean>>()

    @Test
    fun theCoresRingsAreRead() {
        assertEquals(listOf("run", "read", "dishes"), days.routines.map { it.id })
        assertEquals(DayRing(listOf("done", "open", "off"), 1, 2), days.days[1].ring)
        assertNull(days.days[2].ring)
        assertNull(days.routines[2].color)
    }

    // @feature:calendar.routine-rings
    @Test
    fun aRingListsTheDaysRoutinesAndATapChecksOneIn() {
        compose.setContent { RingDays(days) { id, date, ring -> taps += Triple(id, date, ring) } }
        // Today and the day before have one; tomorrow none.
        compose.onAllNodes(hasTestTag("calendar-habits")).assertCountEquals(2)
        compose.onAllNodes(hasTestTag("calendar-habits"))[1].performClick()
        val listed = compose.onAllNodes(hasTestTag("calendar-habit"))
        listed.assertCountEquals(3)
        compose.onAllNodes(hasTestTag("calendar-habit") and hasText("Run")).onFirst().assertIsSelected()
        compose.onAllNodes(hasTestTag("calendar-habit") and hasText("Read")).onFirst().assertIsNotSelected().performClick()
        compose.waitForIdle()
        assertEquals(listOf(Triple("read", "2026-12-15", false)), taps)
        // A chore today: its ring's tap (it may ask who did it).
        compose.onAllNodes(hasTestTag("calendar-habits"))[1].performClick()
        compose.onAllNodes(hasTestTag("calendar-habit") and hasText("Dishes")).onFirst().performClick()
        compose.waitForIdle()
        assertEquals(Triple("dishes", "2026-12-15", true), taps.last())
    }
}

/** The core's 3 days (14 to 16 December, today the 15th) with three routines, as the core writes them. */
internal fun ringDays(): CalendarDaysModel {
    val j = JSONObject(RoutineRingTest::class.java.getResource("/calendar-days.json")!!.readText())
    j.put(
        "routines",
        JSONArray()
            .put(JSONObject().put("id", "run").put("name", "Run").put("icon", "lucide:target").put("color", "blue").put("chore", false))
            .put(JSONObject().put("id", "read").put("name", "Read").put("icon", "emoji:📚").put("color", "violet").put("chore", false))
            .put(JSONObject().put("id", "dishes").put("name", "Dishes").put("icon", "lucide:target").put("color", JSONObject.NULL).put("chore", true)),
    )
    val ring = { states: List<String>, done: Int, count: Int ->
        JSONObject().put("states", JSONArray(states)).put("done", done).put("count", count)
    }
    val days = j.getJSONArray("days")
    days.getJSONObject(0).put("ring", ring(listOf("done", "partial", "missed"), 1, 3))
    days.getJSONObject(1).put("ring", ring(listOf("done", "open", "off"), 1, 2))
    return CalendarDaysModel.parse(j)
}


/** 3 days with [days]' rings, a tap on a routine to [onRoutine]. */
@Composable
internal fun RingDays(days: CalendarDaysModel, onRoutine: (String, String, Boolean) -> Unit = { _, _, _ -> }) = EnsydoTheme {
    CalendarContent(
        rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES },
        monthOf = { ScreenState.Loading },
        range = CalendarRange.ThreeDays,
        now = { java.time.LocalTime.of(10, 0) },
        daysOf = { from -> if (from == null || from == days.from) ScreenState.Ready(days) else ScreenState.Loading },
        onRoutine = onRoutine,
    )
}

/** The rings on 3 days, light and dark, in app/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RoutineRingScreenshotTest {
    private val days = ringDays()

    // @feature:calendar.routine-rings
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = captureRoboImage("screenshots/calendar-rings-light.png") { RingDays(days) }

    // @feature:calendar.routine-rings
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = captureRoboImage("screenshots/calendar-rings-dark.png") { RingDays(days) }
}
