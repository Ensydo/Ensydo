package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** A routine's description typed in place, and its ⋯'s Add description and All routines (`HabitDetail.svelte`). */
class RoutineDescriptionTest : NotesComposeTest() {
    // @feature:habits.description
    @Test
    fun addDescriptionAndAllRoutinesComeAfterEditWhenGiven() {
        var describe by mutableStateOf<(() -> Unit)?>(null)
        var all by mutableStateOf<(() -> Unit)?>(null)
        var picked = ""
        rule.setContent { EnsydoTheme { RoutineMenu("Read", archived = false, watching = false, onEdit = {}, onMove = {}, onDescribe = describe, onAll = all) {} } }
        rule.onNodeWithTag("routine-menu-describe").assertDoesNotExist()
        rule.onNodeWithTag("routine-menu-all").assertDoesNotExist()
        describe = { picked += "d" }
        all = { picked += "a" }
        // The web's order: Edit, Add description, All routines, Move to a list….
        val tops = listOf("routine-menu-edit", "routine-menu-describe", "routine-menu-all", "routine-menu-move")
            .map { rule.onNodeWithTag(it).fetchSemanticsNode().boundsInRoot.top }
        assertEquals(tops.sorted(), tops)
        rule.onNodeWithTag("routine-menu-describe").performClick()
        rule.onNodeWithTag("routine-menu-all").performClick()
        assertEquals("da", picked)
    }

    // @feature:habits.description
    @Test
    fun aDescriptionTypedInPlaceGoesToTheCore() {
        val model = peopleSample("together")
        assertEquals("", model.description)
        var describing by mutableStateOf(true)
        val typed = mutableListOf<String>()
        rule.setContent {
            EnsydoTheme {
                RoutineDetails(ScreenState.Ready(model), describing = describing, onDescribing = { describing = it }, onDescribe = { typed += it })
            }
        }
        rule.onNodeWithTag("routine-description-input").performTextInput("Before breakfast")
        rule.onNodeWithTag("routine-description-input").performImeAction()
        assertEquals(listOf("Before breakfast"), typed)
        assertEquals(false, describing)
        // None and not typing: nothing shown.
        rule.onAllNodesWithTag("routine-description").fetchSemanticsNodes().let { assertEquals(0, it.size) }
    }

    // @feature:habits.description
    @Test
    fun describeSendsTheCoresEvent() {
        val sent = mutableListOf<JSONObject>()
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                sent += event()
            }
        }
        screens.describeRoutine("h", "Before breakfast")
        val got = sent.single()
        assertEquals(true, got.getLong("now") > 0)
        got.remove("now")
        assertEquals("""{"feature":"routine","event":"describe","id":"h","description":"Before breakfast"}""", got.toString())
    }

    // @feature:habits.page
    @Test
    fun theDetailsSayWhichRowsAllRoutinesShows() {
        val rows = peopleSample("together").rows
        assertEquals(2, rows.size)
        assertEquals(true, rows[0].startsWith("list:"))
        assertEquals("cat:", rows[1])
    }
}
