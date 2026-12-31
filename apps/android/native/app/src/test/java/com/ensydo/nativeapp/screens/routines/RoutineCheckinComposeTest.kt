package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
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

    // @feature:habits.skip
    @Test
    fun a_skipped_day_of_the_table_shows_the_skip_icon() {
        val r = withSkips.groups[1].routines[0]
        rule.setContent { EnsydoTheme { RoutineRow(r, com.ensydo.nativeapp.ui.LocalColors.current, onDay = {}) {} } }
        rule.onAllNodesWithTag("day-skipped", useUnmergedTree = true).assertCountEquals(1)
    }

    // @feature:habits.check-in @feature:habits.skip
    @Test
    fun the_add_sheet_moves_sets_and_skips_the_day() {
        rule.setContent { EnsydoTheme { Column { RoutineDaySheet(DaySheet.Add, ScreenState.Ready(sampleDay), { tapped("", it) }, {}) } } }
        rule.onAllNodesWithTag("routine-add-step")[1].performClick()
        rule.onNodeWithTag("routine-add-all").performClick()
        assertEquals(listOf("""{"tap":"by","by":10}""", """{"tap":"all"}"""), taps.map { it.second })
    }

    /** Done closes the Add sheet and takes the amount typed; the sheets that close with their answer have none. */
    // @feature:habits.check-in
    @Test
    fun done_takes_the_amount_typed_and_closes() {
        var closed = 0
        var sheet by mutableStateOf(DaySheet.Add)
        rule.setContent { EnsydoTheme { Column { RoutineDaySheet(sheet, ScreenState.Ready(sampleDay), { tapped("", it) }) { closed++ } } } }
        rule.onNodeWithTag("routine-amount-field").performClick()
        rule.onNodeWithTag("routine-amount-field").performTextReplacement("12")
        rule.onNodeWithTag("sheet-done").performClick()
        assertEquals(1, closed)
        assertEquals(1, taps.size)
        assertEquals(12.0, org.json.JSONObject(taps[0].second).getDouble("count"), 0.0)
        sheet = DaySheet.Slip
        rule.onNodeWithTag("sheet-done").assertDoesNotExist()
    }

    // @feature:habits.chores
    @Test
    fun who_did_it_ticks_it_off_for_them_or_the_user() {
        var closed = 0
        rule.setContent { EnsydoTheme { Column { RoutineDaySheet(DaySheet.Who, ScreenState.Ready(sampleWho), { tapped("", it) }) { closed++ } } } }
        rule.onNodeWithTag("routine-who-them").performClick()
        rule.onNodeWithTag("routine-who-me").performClick()
        assertEquals(listOf("""{"tap":"who","member":"sam"}""", """{"tap":"who","member":null}"""), taps.map { it.second })
        assertEquals(2, closed)
    }

    // @feature:habits.slips
    @Test
    fun log_a_slip_sends_the_slip() {
        rule.setContent {
            EnsydoTheme { Column { RoutineDaySheet(DaySheet.Slip, ScreenState.Ready(sampleDay.copy(kind = "avoid", slipEnds = 9.0)), { tapped("", it) }, {}) } }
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
        // Read out as the web's label: a day named by a word says its date too, whose number it shows
        // (L22w05x9).
        rule.onAllNodesWithTag("routine-month-day")[14].assertContentDescriptionEquals("Read, Yesterday, Dec 15: done")
        rule.onAllNodesWithTag("routine-month-day")[13].assertContentDescriptionEquals("Read, Dec 14: done")
    }

    // @feature:habits.archive-delete
    @Test
    fun the_menu_archives_restores_and_deletes_and_a_watched_routine_still_has_one() {
        val picked = mutableListOf<RoutineSet>()
        var opened = 0
        var archived by mutableStateOf(false)
        var watching by mutableStateOf(false)
        rule.setContent {
            EnsydoTheme {
                Column {
                    // The menu first: the details are taller than the window.
                    RoutineMenu(archived, watching = false, onEdit = {}, onMove = {}) { picked += it }
                    val d = sampleDetails.copy(routine = sampleDetails.routine.copy(watching = watching))
                    RoutineDetails(ScreenState.Ready(d), onMenu = { opened++ })
                }
            }
        }
        rule.onNodeWithTag("routine-menu-open").performClick()
        rule.onNodeWithTag("routine-menu-archive").performClick()
        rule.onNodeWithTag("routine-menu-delete").performClick()
        archived = true
        rule.onNodeWithTag("routine-menu-archive").performClick()
        assertEquals(1, opened)
        assertEquals(listOf(RoutineSet.Archived(true), RoutineSet.Deleted(true), RoutineSet.Archived(false)), picked)
        // One only watched keeps its ⋯ (Category and Stop watching: `HabitDetail.svelte`), not Share.
        watching = true
        rule.onNodeWithTag("routine-menu-open").assertExists()
    }

    // @feature:habits.archive-delete
    @Test
    fun an_archived_routine_opens_its_details_and_is_taken_out_of_the_archive() {
        val opened = mutableListOf<String>()
        val restored = mutableListOf<String>()
        rule.setContent {
            EnsydoTheme { Archived(sampleRoutines.archived, com.ensydo.nativeapp.ui.LocalColors.current, { opened += it }, { restored += it }) }
        }
        rule.onNodeWithTag("routine-archived").assertDoesNotExist()
        rule.onNodeWithTag("routines-archived").performClick()
        rule.onNodeWithTag("routine-archived").performClick()
        rule.onNodeWithTag("routine-restore").performClick()
        assertEquals(listOf("o"), opened)
        assertEquals(listOf("o"), restored)
    }

    // @feature:habits.archive-delete
    @Test
    fun a_set_toasts_with_its_undo_and_a_refused_write_says_so_without_one() {
        val undone = mutableListOf<CheckinEnd>()
        var toast by mutableStateOf<RoutineToast?>(RoutineToast.Checkin(CheckinEnd.Set("h", "Read", RoutineSet.Deleted(true), RoutineSet.Deleted(false))))
        rule.setContent { EnsydoTheme { Toasts(toast) { undone += it } } }
        rule.onNodeWithText("\"Read\" deleted").assertExists()
        rule.onNodeWithTag("routine-toast-undo").performClick()
        assertEquals(listOf<CheckinEnd>(CheckinEnd.Set("h", "Read", RoutineSet.Deleted(true), RoutineSet.Deleted(false))), undone)
        toast = RoutineToast.Checkin(CheckinEnd.Failed)
        rule.onNodeWithText("Your last change wasn't saved. Reload the app, then try again.").assertExists()
        rule.onNodeWithTag("routine-toast-undo").assertDoesNotExist()
        // A check-in that can't be saved yet: to try again shortly, with no Undo.
        toast = RoutineToast.Checkin(CheckinEnd.NotYet)
        rule.onNodeWithText("Can't save this right now. Try again in a moment.").assertExists()
        rule.onNodeWithTag("routine-toast-undo").assertDoesNotExist()
    }

    // @feature:share.routines
    @Test
    fun shares_toast_takes_the_place_of_a_check_ins_in_the_one_host() {
        var toast by mutableStateOf<RoutineToast?>(RoutineToast.Checkin(CheckinEnd.Set("h", "Read", RoutineSet.Deleted(true), RoutineSet.Deleted(false))))
        rule.setContent { EnsydoTheme { Toasts(toast) {} } }
        rule.onNodeWithTag("routine-toast").assertExists()
        toast = RoutineToast.Shared(ShareToast.Invited(listOf("Sam", ""), "Read"))
        rule.onNodeWithTag("routine-share-toast").assertExists()
        rule.onNodeWithText("Invited Sam, Untitled to “Read”").assertExists()
        rule.onNodeWithTag("routine-toast").assertDoesNotExist()
    }

    /** The page's one toast host, as RoutinesScreen draws it. */
    @androidx.compose.runtime.Composable
    private fun Toasts(toast: RoutineToast?, onUndo: (CheckinEnd) -> Unit) {
        val host = androidx.compose.runtime.remember { androidx.compose.material3.SnackbarHostState() }
        ShowRoutineToast(toast, host) {}
        Box { RoutineToastHost(host, null, onUndo) {} }
    }

    // @feature:habits.slips
    @Test
    fun a_slip_not_logged_after_all_closes_the_sheet() {
        var closed = 0
        rule.setContent {
            EnsydoTheme { Column { RoutineDaySheet(DaySheet.Slip, ScreenState.Ready(sampleDay.copy(kind = "avoid", slipEnds = 9.0)), { tapped("", it) }) { closed++ } } }
        }
        rule.onNodeWithTag("routine-slip-cancel").performClick()
        assertEquals(1, closed)
        assertEquals(emptyList<Pair<String, String>>(), taps)
    }

    // @feature:habits.check-in
    @Test
    fun an_amount_too_long_for_the_ring_leaves_the_goal_to_the_screen_reader() {
        var need by mutableStateOf(20.0)
        rule.setContent { EnsydoTheme { RoutineDetails(ScreenState.Ready(sampleDetails.copy(todayAmount = if (need > 20) 1500.0 else 5.0, todayNeed = need)), ::tapped, onAdd = {}) } }
        rule.onNodeWithTag("routine-today").assertTextEquals("5/20")
        need = 2000.0
        rule.onNodeWithTag("routine-today").assertTextEquals("1500").assert(hasStateDescription("1500/2000"))
    }
}
