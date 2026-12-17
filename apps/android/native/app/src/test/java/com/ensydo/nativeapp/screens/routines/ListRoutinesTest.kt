package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.today.TodayModel
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.LocalColors
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Routines beside tasks: the core's rows read as they are, and what a row's taps send. */
class ListRoutinesTest : NotesComposeTest() {
    /** A row as the core writes it (screens/routines.rs `RoutineRow`). */
    private fun row(id: String, extra: String = "") =
        """{"id":"$id","name":"Read","icon":"emoji:📚","color":"blue","kind":"build","done":false,"fraction":0.25,""" +
            """"progress":{"type":"amount","amount":5,"need":20,"unit":"pages"},"listId":"l","listName":null,""" +
            """"checkedBy":["u1","u2"],"takesPart":true,"join":false$extra}"""

    // @feature:habits.in-list
    @Test
    fun a_lists_routines_and_its_day_are_read_from_the_list_screen() {
        val json = JSONObject(
            """{"screen":"list","id":"l","name":"Home","options":{"group":"section","sort":"manual","dir":"asc"},"parts":[],""" +
                """"today":"2026-12-16","routines":[${row("a")},{"id":"b","name":"","icon":null,"color":null,"kind":"avoid",""" +
                """"done":false,"fraction":0,"listId":"l","listName":null,"checkedBy":[],"takesPart":false,"join":true}]}""",
        )
        val m = ListModel.parse(json)
        assertEquals("2026-12-16", m.today)
        assertEquals(listOf("a", "b"), m.routines.map { it.id })
        val a = m.routines[0]
        assertEquals(Progress(5.0, 20.0, "pages"), a.progress)
        assertEquals(listOf("u1", "u2"), a.checkedBy)
        assertEquals("emoji:📚", a.icon)
        assertTrue(a.takesPart)
        val b = m.routines[1]
        assertEquals(null, b.progress)
        assertFalse(b.takesPart)
        assertTrue(b.join)
    }

    // @feature:habits.today-strip
    @Test
    fun todays_routines_come_with_their_lists_name_and_count_against_empty() {
        val json = JSONObject(
            """{"screen":"today","today":"2026-12-16","pinned":[],"overdue":[],"groups":[],"evening":[],"done":[],""" +
                """"routines":[${row("a", "").replace("\"listName\":null", "\"listName\":\"Home\"")}]}""",
        )
        val m = TodayModel.parse(json)
        assertEquals("Home", m.routines.single().listName)
        assertFalse(m.empty)
    }

    // @feature:habits.in-list @feature:habits.today-strip
    @Test
    fun the_check_checks_in_the_row_opens_the_details_and_join_joins() {
        val checked = mutableListOf<String>()
        val opened = mutableListOf<String>()
        val joined = mutableListOf<String>()
        val taps = RoutineTaps(check = { checked += it.id }, open = { opened += it }, join = { joined += it })
        rule.setContent {
            EnsydoTheme {
                LazyColumn {
                    routineBlock("routines", sampleListRoutines, folded = false, taps) { Txt("Routines", Type.section, LocalColors.current.foreground) }
                }
            }
        }
        // The user isn't in the last one: Join in place of its check.
        rule.onAllNodesWithTag("list-habit").assertCountEquals(sampleListRoutines.size)
        rule.onAllNodesWithTag("habit-check").assertCountEquals(sampleListRoutines.size - 1)
        rule.onAllNodesWithTag("habit-check")[0].performClick()
        rule.onAllNodesWithTag("list-habit-name", useUnmergedTree = true)[1].performClick()
        rule.onNodeWithTag("list-habit-join").performClick()
        assertEquals(listOf("r1"), checked)
        assertEquals(listOf("r2"), opened)
        assertEquals(listOf("r5"), joined)
        // How far today got, in the row's words; an untitled one says so.
        rule.onNodeWithText("12 / 20 pages", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("1/2", useUnmergedTree = true).assertExists()
        rule.onAllNodesWithText("Untitled", useUnmergedTree = true).assertCountEquals(1)
    }

    // @feature:habits.in-list
    @Test
    fun a_folded_block_keeps_its_heading_and_no_block_without_routines() {
        rule.setContent {
            EnsydoTheme {
                LazyColumn {
                    routineBlock("folded", sampleListRoutines, folded = true, RoutineTaps()) { Txt("Folded", Type.section, LocalColors.current.foreground) }
                    routineBlock("none", emptyList(), folded = false, RoutineTaps()) { Txt("None", Type.section, LocalColors.current.foreground) }
                }
            }
        }
        rule.onNodeWithText("Folded").assertExists()
        rule.onAllNodesWithTag("list-habit").assertCountEquals(0)
        rule.onAllNodesWithText("None").assertCountEquals(0)
        assertEquals(0, routineItems(emptyList(), false))
        assertEquals(1, routineItems(sampleListRoutines, true))
        assertEquals(1 + sampleListRoutines.size, routineItems(sampleListRoutines, false))
    }
}
