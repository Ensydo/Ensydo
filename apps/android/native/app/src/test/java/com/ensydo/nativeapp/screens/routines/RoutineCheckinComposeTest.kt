package com.ensydo.nativeapp.screens.routines

import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/** What each check-in control sends: the tap's name only, the core works out the rest. */
class RoutineCheckinComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<Pair<String, String>>()
    private val added = mutableListOf<String>()

    private fun tapped(date: String, tap: Tap) {
        taps += date to tap().toString()
    }

    // @feature:habits.check-in @feature:habits.skip
    @Test
    fun the_details_ring_checks_today_in_and_a_hold_opens_its_add_sheet() {
        rule.setContent { EnsydoTheme { RoutineDetails(ScreenState.Ready(sampleDetails), ::tapped, onAdd = { added += it }) } }
        rule.onNodeWithTag("routine-today").performClick()
        rule.onNodeWithTag("routine-today").performTouchInput { longClick() }
        rule.onNodeWithTag("routine-less").performClick()
        rule.onNodeWithTag("routine-skip").performClick()
        rule.onNodeWithTag("routine-add-open").performClick()
        // Minus is off at 0 pages: no tap.
        assertEquals(
            listOf("2026-12-16" to """{"tap":"ring"}""", "2026-12-16" to """{"tap":"skip"}"""),
            taps,
        )
        assertEquals(listOf("2026-12-16", "2026-12-16"), added)
    }

    // @feature:habits.check-in @feature:habits.past-days
    @Test
    fun a_day_of_the_table_is_checked_in() {
        val r = sampleRoutines.groups[1].routines[0]
        val days = mutableListOf<String>()
        rule.setContent { EnsydoTheme { RoutineRow(r, com.ensydo.nativeapp.ui.LocalColors.current, onDay = { days += it }) {} } }
        val marks = rule.onAllNodesWithTag("routine-day").fetchSemanticsNodes().size
        rule.onAllNodesWithTag("routine-day")[marks - 2].performClick()
        assertEquals(listOf(r.recent[r.recent.size - 2].date), days)
    }

    // @feature:habits.check-in @feature:habits.skip
    @Test
    fun the_add_sheet_moves_sets_and_skips_the_day() {
        rule.setContent { EnsydoTheme { RoutineDaySheet(DaySheet.Add, ScreenState.Ready(sampleDay), { tapped("", it) }, {}) } }
        rule.onAllNodesWithTag("routine-add-step")[1].performClick()
        rule.onNodeWithTag("routine-add-all").performClick()
        assertEquals(listOf("""{"tap":"by","by":10}""", """{"tap":"all"}"""), taps.map { it.second })
    }

    // @feature:habits.chores
    @Test
    fun who_did_it_ticks_it_off_for_them_or_the_user() {
        var closed = 0
        rule.setContent { EnsydoTheme { RoutineDaySheet(DaySheet.Who, ScreenState.Ready(sampleWho), { tapped("", it) }) { closed++ } } }
        rule.onNodeWithTag("routine-who-them").performClick()
        rule.onNodeWithTag("routine-who-me").performClick()
        assertEquals(listOf("""{"tap":"who","member":"sam"}""", """{"tap":"who","member":null}"""), taps.map { it.second })
        assertEquals(2, closed)
    }

    // @feature:habits.slips
    @Test
    fun log_a_slip_sends_the_slip() {
        rule.setContent {
            EnsydoTheme { RoutineDaySheet(DaySheet.Slip, ScreenState.Ready(sampleDay.copy(kind = "avoid", slipEnds = 9.0)), { tapped("", it) }, {}) }
        }
        rule.onNodeWithTag("routine-slip-log").performClick()
        assertEquals(listOf("""{"tap":"slip"}"""), taps.map { it.second })
    }

    // @feature:habits.past-days
    @Test
    fun a_day_of_the_month_cycles_or_opens_its_sheet_and_the_arrows_move_the_month() {
        val days = mutableListOf<Pair<String, MonthTap>>()
        val months = mutableListOf<String>()
        val m = sampleMonth.copy(days = sampleMonth.days.mapIndexed { i, d -> if (i == 0) d.copy(tap = MonthTap.Cycle) else d })
        rule.setContent { EnsydoTheme { RoutineMonth(ScreenState.Ready(m), "Read", com.ensydo.nativeapp.ui.LocalColors.current.routineInk(null), { months += it }) { date, tap -> days += date to tap } } }
        rule.onAllNodesWithTag("routine-month-day")[0].performClick()
        rule.onAllNodesWithTag("routine-month-day")[1].performClick()
        // A day ahead isn't a button.
        rule.onAllNodesWithTag("routine-month-day")[17].performClick()
        rule.onNodeWithTag("routine-month-prev").performClick()
        // Today's month: › is off.
        rule.onNodeWithTag("routine-month-next").performClick()
        assertEquals(listOf("2026-12-01" to MonthTap.Cycle, "2026-12-02" to MonthTap.Edit), days)
        assertEquals(listOf("2026-11"), months)
        // Read out as the web's label.
        rule.onAllNodesWithTag("routine-month-day")[14].assertContentDescriptionEquals("Read, Yesterday: done")
    }
}
