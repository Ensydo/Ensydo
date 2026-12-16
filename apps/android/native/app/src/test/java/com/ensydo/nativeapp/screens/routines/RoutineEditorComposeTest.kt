package com.ensydo.nativeapp.screens.routines

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** What the editor's controls send: the change's name and value only; the core applies it. */
class RoutineEditorComposeTest : NotesComposeTest() {
    private val editors = JSONObject(javaClass.getResource("/routine-editor.json")!!.readText()).getJSONArray("editors")
    private val changes = mutableListOf<String>()
    private val saved = mutableListOf<Pair<String, String>>()

    private fun open(i: Int) {
        rule.setContent {
            EnsydoTheme {
                RoutineEditor(
                    RoutineEditorModel.parse(editors.getJSONObject(i)),
                    onChange = { name, _, ch -> changes += "$name ${ch()}" },
                    onSave = { name, description -> saved += name to description },
                )
            }
        }
    }

    // @feature:habits.create
    @Test
    fun a_new_routine_saves_once_it_has_a_name() {
        open(3)
        rule.onNodeWithTag("routine-editor-save").assertIsNotEnabled()
        rule.onNodeWithTag("routine-editor-name").performTextInput("Stretch")
        rule.onNodeWithTag("routine-editor-description").performTextInput("Ten minutes")
        rule.onNodeWithTag("routine-editor-save").assertIsEnabled().performClick()
        assertEquals(listOf("Stretch" to "Ten minutes"), saved)
    }

    // @feature:habits.kinds
    @Test
    fun a_kind_is_sent_with_the_name_as_typed() {
        open(0)
        rule.onNodeWithTag("routine-editor-name").performTextReplacement("Books")
        rule.onNodeWithTag("routine-editor-kind-chore").performClick()
        assertEquals(listOf("""Books {"change":"kind","kind":"chore"}"""), changes)
    }

    // @feature:habits.goals
    @Test
    fun how_often_and_how_much_send_their_picks() {
        open(0)
        rule.onNodeWithTag("routine-editor-often").performClick()
        rule.onNodeWithTag("routine-editor-preset-weekdays").performClick()
        rule.onNodeWithTag("routine-editor-back").performClick()
        rule.onNodeWithTag("routine-editor-amount").performClick()
        rule.onNodeWithTag("routine-editor-unit-km").performClick()
        rule.onNodeWithTag("routine-editor-target").performTextReplacement("30")
        rule.onNodeWithTag("routine-editor-target").performImeAction()
        assertEquals(
            listOf(
                """Pages {"change":"preset","id":"weekdays"}""",
                """Pages {"change":"amountUnit","unit":"km"}""",
                """Pages {"change":"target","target":30}""",
            ),
            changes,
        )
    }

    // @feature:habits.goals
    @Test
    fun a_step_beyond_the_target_and_an_own_word_are_sent() {
        open(0)
        rule.onNodeWithTag("routine-editor-amount").performClick()
        // Pages: 20 a day, 5 a tap; a tap may add more than the target.
        rule.onNodeWithTag("routine-editor-step").performScrollTo().performTextReplacement("250")
        rule.onNodeWithTag("routine-editor-own-unit").performScrollTo().performTextInput("chapters")
        rule.onNodeWithTag("routine-editor-own-unit").performImeAction()
        // Typed as a number under the core's least: the least, and the field says so.
        rule.onNodeWithTag("routine-editor-target").performScrollTo().performTextReplacement("0")
        rule.onNodeWithTag("routine-editor-target").performImeAction()
        rule.onNodeWithTag("routine-editor-target").assertTextContains("1")
        assertEquals(
            listOf(
                """Pages {"change":"step","step":250}""",
                """Pages {"change":"amountUnit","unit":"chapters"}""",
                """Pages {"change":"target","target":1}""",
            ),
            changes,
        )
    }

    // @feature:habits.goals
    @Test
    fun customs_panel_sends_its_shape_and_interval() {
        open(2)
        // (Opened on How often by a tap, as a person would.)
        rule.onNodeWithTag("routine-editor-often").performClick()
        rule.onNodeWithTag("routine-editor-shape-days").performClick()
        rule.onNodeWithTag("routine-editor-from-schedule").performScrollTo().performClick()
        rule.onNodeWithTag("routine-editor-every").performScrollTo().performTextReplacement("2")
        rule.onNodeWithTag("routine-editor-every").performImeAction()
        assertEquals(
            listOf(
                """Pages {"change":"shape","shape":"days"}""",
                """Pages {"change":"from","from":"schedule"}""",
                """Pages {"change":"every","n":2}""",
            ),
            changes,
        )
    }
}
