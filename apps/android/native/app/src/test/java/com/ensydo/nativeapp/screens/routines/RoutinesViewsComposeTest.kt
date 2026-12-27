package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.click
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsOff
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
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalDev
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

    // @feature:habits.page @feature:habits.description
    @Test
    fun the_view_menu_groups_by_list_and_shows_descriptions() {
        val by = mutableListOf<RoutinesGroupBy>()
        val described = mutableListOf<Boolean>()
        rule.setContent {
            EnsydoTheme {
                RoutinesViewMenu(
                    true, RoutinesView.Table, onDismiss = {}, RoutinesDays.Auto, {},
                    RoutinesGroupBy.Category, { by += it }, false, { described += it },
                ) {}
            }
        }
        rule.onNodeWithTag("routines-view-group-category").assertIsSelected()
        rule.onNodeWithTag("routines-view-group-list").assertIsNotSelected()
        rule.onNodeWithText("Group by").assertIsDisplayed()
        rule.onNodeWithTag("routines-view-group-list").performClick()
        rule.onNodeWithTag("routines-view-description").assertIsOff()
        rule.onNodeWithTag("routines-view-description").performClick()
        assertEquals(listOf(RoutinesGroupBy.List), by)
        assertEquals(listOf(true), described)
    }

    // @feature:habits.description
    @Test
    fun a_card_and_a_table_row_show_the_description_the_core_gave() {
        val r = sampleRoutines(RoutinesView.Week).groups[1].routines[0].copy(description = "Before breakfast")
        val model = sampleRoutines(RoutinesView.Week)
        rule.setContent {
            EnsydoTheme { RoutineCard(r, RoutinesView.Week, model.today, model.days, null, LocalColors.current, onDay = {}, onRing = {}, onHold = {}) {} }
        }
        rule.onNodeWithTag("routine-card-description", useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithText("Before breakfast", useUnmergedTree = true).assertIsDisplayed()
    }

    // @feature:habits.description
    @Test
    fun a_table_row_shows_the_description_after_the_name() {
        val r = sampleRoutines(RoutinesView.Table).groups[1].routines[0].copy(description = "Before breakfast")
        // The table's 5 days at the least, as a phone's width leaves room for beside the names.
        rule.setContent { EnsydoTheme { RoutineRow(r, LocalColors.current, table = TableDays(r.recent.size, 5)) {} } }
        rule.onNodeWithTag("routine-row-description", useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithText("Before breakfast", useUnmergedTree = true).assertIsDisplayed()
    }

    // Kept on this device as the web's prefs (`routines-group-by`, `routines-descriptions`): a new start reads them back.
    // @feature:habits.page @feature:habits.description
    @Test
    fun the_device_keeps_the_grouping_and_the_descriptions() {
        val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
        assertEquals(PageLook(), RoutinesViewStore.prefs(app).load())
        RoutinesViewStore.prefs(app).save(PageLook(by = RoutinesGroupBy.List, descriptions = true))
        val again = RoutinesViewStore.prefs(app).load()
        assertEquals(RoutinesGroupBy.List, again.by)
        assertEquals(true, again.descriptions)
    }

    @Test
    fun the_look_keys_group_by_list_and_descriptions_and_the_cards_read_theirs() {
        assertEquals(
            """{"screen":"routines","look":{"by":"list","descriptions":true}}""",
            RoutinesViewModel.key(PageLook(by = RoutinesGroupBy.List, descriptions = true)),
        )
        assertEquals("""{"screen":"routines"}""", RoutinesViewModel.key(PageLook(by = RoutinesGroupBy.Category)))
        val base = """{"id":"a","name":"A","kind":"build","stats":{"total":0}}"""
        assertEquals(null, routine(org.json.JSONObject(base)).description)
        assertEquals("Twice", routine(org.json.JSONObject(base.dropLast(1) + ""","description":"Twice"}""")).description)
        assertEquals(RoutinesGroupBy.Category, RoutinesGroupBy.of("people"))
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
    fun the_view_menu_opens_what_the_marks_mean() {
        rule.setContent {
            EnsydoTheme {
                var menu by remember { mutableStateOf(true) }
                var open by remember { mutableStateOf(false) }
                RoutinesViewMenu(menu, RoutinesView.Week, { menu = false }, onLegend = { open = true }) {}
                RoutinesLegendSheet(open) { open = false }
            }
        }
        rule.onNodeWithTag("routines-legend").assertDoesNotExist()
        rule.onNodeWithTag("routines-legend-open").performClick()
        rule.onNodeWithTag("routines-views").assertDoesNotExist()
        rule.onNodeWithTag("routines-legend").assertExists()
        rule.onNodeWithText("Avoid · Something to cut out").assertExists()
        rule.onNodeWithText("Tap a past day to change it").assertExists()
    }

    /** The line under the title says which routines show and opens the way to choose them, all 48 dp of it, in the usual header and the other flat ones (B5TGSvA3). */
    // @feature:habits.sidebar
    @Test
    fun the_line_under_the_title_opens_which_routines_show() {
        var look by mutableStateOf<String?>(null)
        var model by mutableStateOf(sampleRoutines.copy(shown = 7, total = 7))
        var opened = 0
        rule.setContent {
            CompositionLocalProvider(LocalDev provides DevState().with(DevSwitches.ListHeader, look)) {
                EnsydoTheme { RoutinesContent(ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(), onLayers = { opened++ }) {} }
            }
        }
        for (l in listOf(null, "D", "E", "F")) {
            look = l
            model = model.copy(shown = 7)
            rule.onNodeWithText("All routines").assertIsDisplayed()
            model = model.copy(shown = 5)
            rule.onNodeWithText("5 of 7 routines").assertIsDisplayed()
            opened = 0
            rule.onNodeWithTag("view-subtitle").assertHeightIsAtLeast(48.dp).performTouchInput { click(Offset(centerX, 2f)) }
            rule.onNodeWithTag("view-subtitle").performTouchInput { click(Offset(centerX, height - 2f)) }
            assertEquals("$l", 2, opened)
        }
    }
}
