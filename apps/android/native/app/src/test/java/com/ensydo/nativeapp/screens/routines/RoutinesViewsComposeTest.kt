package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import androidx.compose.ui.test.hasTestTag
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Routines page's views: the View menu picks one, a card's check and days check in. */
class RoutinesViewsComposeTest : NotesComposeTest() {
    // @feature:habits.page
    @Test
    fun the_view_menu_ticks_the_view_shown_and_picks_another() {
        val picked = mutableListOf<RoutinesView>()
        rule.setContent {
            EnsydoTheme {
                var shown by remember { mutableStateOf(RoutinesView.Table) }
                var open by remember { mutableStateOf(false) }
                RoutinesContent(
                    ScreenState.Ready(sampleRoutines(shown)),
                    remember { Chrome() },
                    rememberLazyListState(),
                    onView = { open = true },
                    viewMenu = {
                        RoutinesViewMenu(open, shown, onDismiss = { open = false }) {
                            picked += it
                            shown = it
                            open = false
                        }
                    },
                ) {}
            }
        }
        rule.onNodeWithTag("view-options").performClick()
        rule.onNodeWithTag("routines-view-table").assertIsSelected()
        rule.onNodeWithTag("routines-view-year").assertIsNotSelected()
        rule.onNodeWithTag("routines-view-year").performClick()
        assertEquals(listOf(RoutinesView.Year), picked)
        // The page draws the year it was given, and the menu ticks Year now.
        assertTrue(rule.onAllNodesWithTag("routine-year", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        rule.onNodeWithTag("view-options").performClick()
        rule.onNodeWithTag("routines-view-year").assertIsSelected()
        rule.onNodeWithTag("routines-view-table").assertIsNotSelected()
    }

    // @feature:habits.page @feature:habits.check-in @feature:habits.past-days
    @Test
    fun a_cards_check_rings_today_a_hold_asks_and_a_day_checks_it_in() {
        val model = sampleRoutines(RoutinesView.Week)
        val r = model.groups[1].routines[0]
        val sent = mutableListOf<String>()
        rule.setContent {
            EnsydoTheme {
                RoutineCard(
                    r, RoutinesView.Week, model.today, model.days, null, LocalColors.current,
                    onDay = { sent += "day $it" },
                    onRing = { sent += "ring" },
                    onHold = { sent += "hold" },
                ) { sent += "open" }
            }
        }
        rule.onNodeWithTag("routine-check").performClick()
        rule.onNodeWithTag("routine-check").performTouchInput { longClick() }
        rule.onAllNodes(hasTestTag("routine-day") and inSight)[0].performClick()
        rule.onNodeWithTag("routine-card").performClick()
        assertEquals(listOf("ring", "hold", "day " + r.week[0].date, "open"), sent)
    }

    // A goal of a few times a week shows its count, but a check-in finishes the day: Mark done, not One more (the core's `more`).
    // @feature:habits.check-in
    @Test
    fun a_cards_check_says_one_more_only_when_a_check_in_doesnt_finish_the_day() {
        val r = sampleRoutines(RoutinesView.Week).groups[1].routines[0]
        val week = r.copy(name = "Swim", progress = Progress(1.0, 3.0, null))
        val twice = r.copy(name = "Stretch", progress = Progress(1.0, 2.0, null), more = true)
        rule.setContent {
            EnsydoTheme {
                androidx.compose.foundation.layout.Column {
                    for (x in listOf(week, twice)) RoutineCheck(x, LocalColors.current.routineInk(x.color), LocalColors.current, 24.dp, onTap = {}, onHold = {})
                }
            }
        }
        rule.onAllNodesWithTag("routine-check")[0].assertContentDescriptionEquals("Mark Swim done")
        rule.onAllNodesWithTag("routine-check")[1].assertContentDescriptionEquals("One more for Stretch")
    }

    @Test
    fun the_cards_more_comes_from_the_core() {
        val base = """{"id":"a","name":"A","kind":"build","stats":{"total":0}}"""
        assertEquals(false, routine(org.json.JSONObject(base)).more)
        assertEquals(true, routine(org.json.JSONObject(base.dropLast(1) + ""","more":true}""")).more)
    }

    // @feature:habits.page
    @Test
    fun a_compact_line_rings_today_and_opens_its_details() {
        val r = sampleRoutines(RoutinesView.Compact).groups[1].routines[0]
        val sent = mutableListOf<String>()
        rule.setContent {
            EnsydoTheme { RoutineLine(r, LocalColors.current, onRing = { sent += "ring" }, onHold = { sent += "hold" }) { sent += "open" } }
        }
        rule.onNodeWithTag("routine-check").performClick()
        rule.onNodeWithTag("routine-check").performTouchInput { longClick() }
        rule.onNodeWithTag("routine-line").performClick()
        assertEquals(listOf("ring", "hold", "open"), sent)
    }

    // @feature:habits.page
    @Test
    fun a_page_that_fails_says_so() {
        rule.setContent { EnsydoTheme { RoutinesContent(ScreenState.Failed, remember { Chrome() }, rememberLazyListState(), onView = {}) {} } }
        rule.onNodeWithText("Something went wrong").assertIsDisplayed()
    }

    // @feature:habits.sidebar
    @Test
    fun the_question_mark_opens_what_the_marks_mean() {
        rule.setContent {
            EnsydoTheme {
                var open by remember { mutableStateOf(false) }
                RoutinesContent(ScreenState.Ready(sampleRoutines), remember { Chrome() }, rememberLazyListState(), onLegend = { open = true }) {}
                RoutinesLegendSheet(open) { open = false }
            }
        }
        rule.onNodeWithTag("routines-legend").assertDoesNotExist()
        rule.onNodeWithTag("routines-legend-open").performClick()
        rule.onNodeWithTag("routines-legend").assertExists()
        rule.onNodeWithText("Avoid · Something to cut out").assertExists()
        rule.onNodeWithText("Tap a past day to change it").assertExists()
    }
}
