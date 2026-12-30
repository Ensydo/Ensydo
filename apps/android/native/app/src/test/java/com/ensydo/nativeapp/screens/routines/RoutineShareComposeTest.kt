package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the Share sheet's controls send: the picks for the core's next sheet, the mode, and Share. */
class RoutineShareComposeTest : NotesComposeTest() {
    private val sample = JSONObject(javaClass.getResource("/routine-share.json")!!.readText())
    private val picks = mutableListOf<List<SharePick>>()
    private val modes = mutableListOf<String>()
    private val shares = mutableListOf<Boolean>()

    private fun sheet(i: Int) = RoutineShareModel.parse(sample.getJSONArray("sheets").getJSONObject(i))

    private fun open(i: Int, picked: List<SharePick>? = null, current: Boolean = true) {
        val model = sheet(i)
        rule.setContent {
            EnsydoTheme {
                RoutineShare(
                    model,
                    picked ?: model.picks,
                    current,
                    onPicks = { picks += it },
                    onMode = { modes += it },
                    onShare = { shares += it },
                )
            }
        }
    }

    // @feature:habits.share @feature:share.routines
    @Test
    fun ticking_a_person_picks_them() {
        open(0)
        rule.onNodeWithTag("routine-share-go").assertIsNotEnabled()
        rule.onAllNodesWithTag("routine-share-tick")[0].performClick()
        assertEquals(listOf(listOf(SharePick(id = "sam"))), picks)
    }

    /** TalkBack reads one checkbox per person, with the name and whether it's ticked (eTJgNVCf). */
    // @feature:habits.share @feature:share.routines
    @Test
    fun a_persons_row_is_one_named_checkbox() {
        open(1)
        val people = sheet(1).people
        val rows = rule.onAllNodesWithTag("routine-share-tick").fetchSemanticsNodes()
        assertEquals(people.map { if (it.ticked) ToggleableState.On else ToggleableState.Off }, rows.map { it.config[SemanticsProperties.ToggleableState] })
        assertTrue(rows.all { r -> r.config[SemanticsProperties.Text].any { it.text.isNotBlank() } })
        assertEquals(people.size, rule.onAllNodes(isToggleable()).fetchSemanticsNodes().size)
    }

    // @feature:habits.share @feature:share.routines
    @Test
    fun a_watcher_does_it_too_and_an_address_is_added() {
        open(1)
        // Kim watches: Does it too.
        rule.onAllNodesWithTag("routine-share-role-does")[1].performClick()
        rule.onNodeWithTag("routine-share-someone-new").performScrollTo().performClick()
        rule.onNodeWithTag("routine-share-new-email").performTextInput("ada@example.com")
        rule.onNodeWithTag("routine-share-new-add").performClick()
        val sam = SharePick(id = "sam")
        val address = SharePick(email = "new@example.com")
        assertEquals(
            listOf(
                listOf(sam, SharePick(id = "kim"), address),
                listOf(sam, SharePick(id = "kim", watches = true), address, SharePick(email = "ada@example.com")),
            ),
            picks,
        )
    }

    // @feature:habits.share @feature:share.routines
    @Test
    fun the_mode_and_share_go_to_the_core() {
        open(1)
        rule.onNodeWithTag("routine-share-mode-together").performScrollTo().performClick()
        rule.onNodeWithTag("routine-share-go").assertIsEnabled().assertTextContains("Share with 3 people").performClick()
        assertEquals(listOf("together"), modes)
        assertEquals(listOf(false), shares)
    }

    // @feature:habits.share @feature:share.routines
    @Test
    fun while_the_core_works_a_change_starts_from_the_sheets_picks_and_share_waits() {
        // The last sheet (nobody ticked) still shows, but Sam is picked already.
        open(0, picked = listOf(SharePick(id = "sam")), current = false)
        rule.onNodeWithTag("routine-share-go").assertIsNotEnabled()
        rule.onAllNodesWithTag("routine-share-tick")[1].performClick()
        assertEquals(listOf(listOf(SharePick(id = "sam"), SharePick(id = "kim"))), picks)
    }

    /** Picks made before the list's people are known would hold only the new one, and Share would take the others out (QTZysZZ4). */
    // @feature:habits.share @feature:share.routines
    @Test
    fun nobody_is_picked_until_the_lists_people_are_known() {
        val known = mutableStateOf(false)
        val model = sheet(0)
        rule.setContent {
            EnsydoTheme {
                RoutineShare(model.copy(ready = known.value), model.picks, true, onPicks = { picks += it }, onMode = {}, onShare = {})
            }
        }
        rule.onAllNodesWithTag("routine-share-tick")[0].performClick()
        assertEquals(emptyList<List<SharePick>>(), picks)
        rule.onNodeWithTag("routine-share-someone-new").performScrollTo().performClick()
        rule.onNodeWithTag("routine-share-new-email").performTextInput("ada@example.com")
        rule.onNodeWithTag("routine-share-new-add").assertIsNotEnabled().performClick()
        assertEquals(emptyList<List<SharePick>>(), picks)
        // Known now: what was typed is still there.
        known.value = true
        rule.onNodeWithTag("routine-share-new-add").assertIsEnabled().performClick()
        rule.onAllNodesWithTag("routine-share-tick")[0].performScrollTo().performClick()
        assertEquals(listOf(listOf(SharePick(email = "ada@example.com")), listOf(SharePick(id = "sam"))), picks)
    }

    // @feature:habits.share
    @Test
    fun the_sheet_opens_on_the_cores_way_and_a_tab_switches_it() {
        val ways = mutableListOf<ShareWay>()
        val inGarden = sheet(2)
        assertEquals(ShareWay.List, inGarden.opens)
        rule.setContent {
            EnsydoTheme {
                Column {
                    RoutineShareTabs(inGarden.opens, { ways += it }, people = { Text("people") }) { Text("lists") }
                }
            }
        }
        rule.onNodeWithTag("routine-share-way-list").assertIsSelected()
        rule.onNodeWithText("lists").assertExists()
        rule.onNodeWithText("people").assertDoesNotExist()
        rule.onNodeWithTag("routine-share-way-people").performClick()
        assertEquals(listOf(ShareWay.People), ways)
    }

    // @feature:habits.share
    @Test
    fun in_a_list_is_the_move_sheets_picker_under_the_tabs() {
        val move = RoutineMoveModel.parse(JSONObject(javaClass.getResource("/routine-move.json")!!.readText()).getJSONArray("sheets").getJSONObject(1))
        val moves = mutableListOf<MovePick>()
        rule.setContent {
            EnsydoTheme {
                Column {
                    RoutineShareTabs(ShareWay.List, {}, people = {}) {
                        RoutineMove(move, onPick = {}) { moves += it }
                    }
                }
            }
        }
        rule.onNodeWithText("Move to a list…").assertDoesNotExist()
        rule.onNodeWithTag("routine-move-save").performClick()
        assertEquals(listOf(move.pick), moves)
    }
}
