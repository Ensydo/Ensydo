package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.await
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.SheetField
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
        rule.setContent { EnsydoTheme { RoutineMenu(archived = false, watching = false, onEdit = {}, onMove = {}, onDescribe = describe, onAll = all) {} } }
        rule.onNodeWithTag("routine-menu-describe").assertDoesNotExist()
        rule.onNodeWithTag("routine-menu-all").assertDoesNotExist()
        describe = { picked += "d" }
        all = { picked += "a" }
        // Edit and Move to a list… are the tiles on top, then the web's order: Add description, All routines.
        val tops = listOf("routine-menu-edit", "routine-menu-move", "routine-menu-describe", "routine-menu-all")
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
                RoutineDetails(ScreenState.Ready(model), describing = describing, onDescribing = { describing = it }, onDescribe = { md, _ -> typed += md })
            }
        }
        rule.onNodeWithTag("routine-description-input").performTextInput("Before breakfast")
        rule.onNodeWithTag("routine-description-input").performImeAction()
        assertEquals(listOf("Before breakfast"), typed)
        assertEquals(false, describing)
        // None and not typing: nothing shown.
        rule.onAllNodesWithTag("routine-description").fetchSemanticsNodes().let { assertEquals(0, it.size) }
    }

    /** Changed on another device while its field is open: left as it was it's not sent, typed it goes with the text it was typed over (zrVb0iBW). */
    // @feature:habits.description
    @Test
    fun aDescriptionChangedElsewhereMeanwhileStays() {
        var model by mutableStateOf(peopleSample("together").copy(description = "Before breakfast"))
        var describing by mutableStateOf(true)
        val typed = mutableListOf<Pair<String, String>>()
        rule.setContent {
            EnsydoTheme {
                RoutineDetails(ScreenState.Ready(model), describing = describing, onDescribing = { describing = it }, onDescribe = { md, was -> typed += md to was })
            }
        }
        model = model.copy(description = "After lunch")
        rule.waitForIdle()
        rule.onNodeWithTag("routine-description-input").performImeAction()
        rule.waitForIdle()
        assertEquals(emptyList<Pair<String, String>>(), typed)

        describing = true
        rule.waitForIdle()
        model = model.copy(description = "After lunch, at home")
        rule.waitForIdle()
        rule.onNodeWithTag("routine-description-input").performTextInput("!")
        rule.onNodeWithTag("routine-description-input").performImeAction()
        assertEquals(listOf("After lunch!" to "After lunch"), typed)
    }

    /** Another routine's reminder tapped while a description is typed: it stays the one's it was typed for. */
    // @feature:habits.description
    @Test
    fun aDescriptionBeingTypedStaysWithItsRoutine() {
        val first = peopleSample("together")
        val second = first.copy(routine = first.routine.copy(id = "other"))
        var shown by mutableStateOf(first)
        val typed = mutableListOf<Pair<String, String>>()
        rule.setContent {
            EnsydoTheme {
                val m = shown
                var describing by remember(m.routine.id) { mutableStateOf(m.routine.id == first.routine.id) }
                RoutineDetails(ScreenState.Ready(m), describing = describing, onDescribing = { describing = it }, onDescribe = { md, _ -> typed += m.routine.id to md })
            }
        }
        rule.onNodeWithTag("routine-description-input").performTextInput("Before breakfast")
        shown = second
        rule.await { rule.onAllNodesWithTag("routine-description-input").fetchSemanticsNodes().isEmpty() }
        assertEquals(listOf(first.routine.id to "Before breakfast"), typed)
        rule.onNodeWithTag("routine-description-input").assertDoesNotExist()
    }

    // @feature:habits.description
    @Test
    fun theDetailsFieldStopsAtTheCoresLimit() {
        val model = peopleSample("together").copy(descriptionMax = 5)
        val typed = mutableListOf<String>()
        rule.setContent {
            EnsydoTheme {
                RoutineDetails(ScreenState.Ready(model), describing = true, onDescribing = {}, onDescribe = { md, _ -> typed += md })
            }
        }
        rule.onNodeWithTag("routine-description-input").performTextInput("Before breakfast")
        rule.onNodeWithTag("routine-description-input").performImeAction()
        assertEquals(listOf("Befor"), typed)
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
        screens.describeRoutine("h", "Before breakfast", "Before")
        val got = sent.single()
        assertEquals(true, got.getLong("now") > 0)
        got.remove("now")
        assertEquals("""{"feature":"routine","event":"describe","id":"h","description":"Before breakfast","was":"Before"}""", got.toString())
    }

    // @feature:habits.page
    @Test
    fun theDetailsSayWhichRowsAllRoutinesShows() {
        val rows = peopleSample("together").rows
        assertEquals(2, rows.size)
        assertEquals(true, rows[0].startsWith("list:"))
        assertEquals("cat:", rows[1])
    }

    // @feature:habits.description
    @Test
    fun typingStopsAtTheLimitButALongerDescriptionIsntCut() {
        // As the web's maxlength: what's typed past it is left off, a paste cut to the room left.
        assertEquals("abcd", typedUpTo("abc", "abcd", 4))
        assertEquals("abcd", typedUpTo("abcd", "abcde", 4))
        assertEquals("abXd", typedUpTo("abd", "abXYZd", 4))
        // Not half a surrogate pair (UTF-16 units, as the web counts).
        assertEquals("abc", typedUpTo("abc", "abc\uD83D\uDE00", 4))
        // Longer already (from elsewhere): kept, typing more stops, deleting works.
        val long = "x".repeat(600)
        assertEquals(long, typedUpTo(long, long + "y", 500))
        assertEquals(long.dropLast(1), typedUpTo(long, long.dropLast(1), 500))
        assertEquals("y" + long.drop(1), typedUpTo(long, "y" + long.drop(1), 500))
        // The cursor goes after what went in.
        val v = typedUpTo(TextFieldValue("abd", TextRange(2)), TextFieldValue("abXYZd", TextRange(5)), 4)
        assertEquals("abXd", v.text)
        assertEquals(TextRange(3), v.selection)
    }

    // @feature:habits.description
    @Test
    fun anUnlabelledFieldSaysWhatItsForAfterWhatsTyped() {
        rule.setContent { EnsydoTheme { SheetField(null, "Walk", {}, "field", description = "Description") } }
        val config = rule.onNodeWithTag("field").fetchSemanticsNode().config
        // What's typed is the field's text; what it's for comes with it, after it.
        assertEquals("Walk", config[SemanticsProperties.EditableText].text)
        assertEquals(listOf("Description"), config[SemanticsProperties.Text].map { it.text })
    }
}
