package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The calendar's header: the view menu switches the range, a date is gone to and Today comes back. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CalendarNavTest {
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

    private fun json(name: String) = JSONObject(javaClass.getResource("/$name")!!.readText())
    private val month = CalendarModel.parse(json("calendar-month.json"))
    private val days = CalendarDaysModel.parse(json("calendar-days.json"))

    private var range by mutableStateOf(CalendarRange.Month)
    private var anchor by mutableStateOf<String?>("unset")
    private val asked = mutableListOf<String?>()

    private fun show() = compose.setContent {
        EnsydoTheme {
            CalendarContent(
                rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES },
                monthOf = { ScreenState.Ready(month) },
                range = range,
                anchor = anchor.takeIf { it != "unset" },
                onRange = { range = it },
                onAnchor = { anchor = it },
                now = { java.time.LocalTime.of(10, 0) },
                daysOf = { from ->
                    asked += from
                    ScreenState.Ready(days)
                },
            )
        }
    }

    // @feature:calendar.views
    @Test
    fun theViewMenuSwitchesTheRange() {
        show()
        compose.onAllNodesWithTag("calendar-month").onFirst().assertExists()
        compose.onNodeWithTag("calendar-view").performClick()
        compose.onNodeWithTag("calendar-view-3day").performClick()
        compose.waitForIdle()
        assertEquals(CalendarRange.ThreeDays, range)
        compose.onAllNodesWithTag("calendar-days").onFirst().assertExists()
        compose.onNodeWithTag("calendar-view").performClick()
        compose.onNodeWithTag("calendar-view-schedule").performClick()
        compose.waitForIdle()
        compose.onAllNodesWithTag("calendar-schedule").onFirst().assertExists()
    }

    // @feature:calendar.go-to-date
    @Test
    fun aDateIsGoneToAndTodayComesBack() {
        range = CalendarRange.Day
        show()
        compose.onNodeWithTag("calendar-title").performClick()
        compose.onNodeWithTag("calendar-jump").assertExists()
        // December 2026 is shown (today's month): the 23rd.
        compose.onAllNodesWithText("December 23, 2026", substring = true).onFirst().performClick()
        compose.waitForIdle()
        assertEquals("2026-12-23", anchor)
        compose.onNodeWithTag("calendar-today").performClick()
        compose.waitForIdle()
        assertEquals(null, anchor)
    }
}
