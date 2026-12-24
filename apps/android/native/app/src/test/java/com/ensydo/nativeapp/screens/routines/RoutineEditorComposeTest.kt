package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.await
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the editor's controls send: the change's name and value only; the core applies it. */
class RoutineEditorComposeTest : NotesComposeTest() {
    private val sample = JSONObject(javaClass.getResource("/routine-editor.json")!!.readText())
    private val editors = sample.getJSONArray("editors")
    private val changes = mutableListOf<String>()
    private val saved = mutableListOf<Pair<String, String>>()

    private fun open(i: Int, from: String = "editors") {
        rule.setContent {
            EnsydoTheme {
                RoutineEditor(
                    RoutineEditorModel.parse(sample.getJSONArray(from).getJSONObject(i)),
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

    // @feature:habits.create
    @Test
    fun over_the_keyboard_the_fields_scroll_and_create_stays() {
        rule.setContent {
            EnsydoTheme {
                // What's left of a phone over its keyboard.
                Box(Modifier.height(300.dp).testTag("room")) {
                    RoutineEditor(RoutineEditorModel.parse(editors.getJSONObject(3)), { _, _, _ -> }, { _, _ -> })
                }
            }
        }
        val room = rule.onNodeWithTag("room").fetchSemanticsNode().boundsInRoot
        val save = rule.onNodeWithTag("routine-editor-save").fetchSemanticsNode()
        // (Its whole height, not what a scroller leaves of it.)
        assertTrue("under the room's end", save.positionInRoot.y + save.size.height <= room.bottom)
    }

    // @feature:habits.create
    @Test
    fun the_name_and_description_say_what_they_are_with_no_label_shown() {
        open(3)
        // No label over them (the web's): TalkBack still says Name and Description.
        // Empty, the greyed hint says it; typed in, the unseen label does, after what's typed (no content description over that).
        rule.onAllNodesWithText("Description (optional)", useUnmergedTree = true).assertCountEquals(1)
        rule.onNodeWithTag("routine-editor-name").performTextInput("Stretch")
        rule.onNodeWithTag("routine-editor-name").assert(hasText("Name") and hasText("Stretch") and SemanticsMatcher.keyNotDefined(SemanticsProperties.ContentDescription))
        rule.onNodeWithTag("routine-editor-description").performTextInput("Before breakfast")
        rule.onNodeWithTag("routine-editor-description").assert(hasText("Description") and hasText("Before breakfast") and SemanticsMatcher.keyNotDefined(SemanticsProperties.ContentDescription))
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

    // @feature:habits.create
    @Test
    fun the_colours_and_icons_send_their_picks() {
        // The new routine with the custom colour (hue 145) and the dumbbell.
        open(1, "lookEditors")
        rule.onNodeWithTag("routine-editor-icon").performClick()
        rule.onNodeWithTag("color-teal").performClick()
        rule.onNodeWithTag("color-none").performClick()
        rule.onNodeWithTag("color-strength-soft").performScrollTo().performClick()
        rule.onNodeWithTag("icon-reset").performScrollTo().performClick()
        // Lucide's icons come from the assets, off the main thread.
        rule.onNodeWithTag("icon-search").performScrollTo()
        rule.await { rule.onAllNodesWithTag("icon-grid").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("icon-grid").performScrollTo()
        rule.onNodeWithTag("icon-categories").performScrollToNode(hasTestTag("icon-categories-general"))
        rule.onNodeWithTag("icon-categories-general").performClick()
        rule.onNodeWithTag("icon-heart").performClick()
        rule.onNodeWithTag("icon-search").performScrollTo().performTextInput("cart")
        rule.onNodeWithTag("icon-grid").performScrollTo()
        // (The search runs off the main thread.)
        rule.await { rule.onAllNodesWithTag("icon-shopping-cart").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("icon-shopping-cart").performClick()
        rule.onNodeWithTag("icon-type-emoji").performClick()
        rule.await { rule.onAllNodesWithTag("emoji-grid").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("emoji-search").performScrollTo().performTextInput("thumbs up")
        rule.await { rule.onAllNodesWithTag("emoji-grid").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("emoji-grid").performScrollTo()
        // (The search runs off the main thread.)
        rule.await { rule.onAllNodesWithTag("emoji-👍").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("emoji-👍").performClick()
        assertEquals(
            listOf(
                """ {"change":"color","color":"teal"}""",
                """ {"change":"color","color":null}""",
                """ {"change":"soft","soft":true}""",
                """ {"change":"noIcon"}""",
                """ {"change":"lucide","name":"heart"}""",
                """ {"change":"lucide","name":"shopping-cart"}""",
                """ {"change":"emoji","emoji":"👍"}""",
            ),
            changes,
        )
    }

    // @feature:habits.reminders
    @Test
    fun a_reminder_is_added_at_the_time_set_and_taken_away() {
        open(2, "lookEditors")
        rule.onNodeWithTag("routine-editor-reminders").performScrollTo().assertTextContains("7:30", substring = true).performClick()
        rule.onNodeWithTag("routine-editor-remove-07:30").performClick()
        rule.onNodeWithTag("routine-editor-add-reminder").performClick()
        rule.onNodeWithTag("time-suggest-18:00").performClick()
        rule.onNodeWithTag("time-set").performScrollTo().performClick()
        // Back on Reminders.
        rule.onNodeWithTag("routine-editor-add-reminder").assertIsEnabled()
        assertEquals(
            listOf(
                """ {"change":"removeReminder","time":"07:30"}""",
                """ {"change":"addReminder","time":"18:00"}""",
            ),
            changes,
        )
    }

    // @feature:habits.create
    @Test
    fun a_list_and_whose_check_ins_count_are_sent() {
        open(0, "placeEditors")
        rule.onNodeWithTag("routine-editor-mode-each").performScrollTo().performClick()
        rule.onNodeWithTag("routine-editor-list").performScrollTo().performClick()
        rule.onNodeWithTag("routine-editor-list-me").assertIsDisplayed()
        rule.onNodeWithTag("routine-editor-list-l2").performClick()
        // Back on the routine once it's picked.
        rule.onNodeWithTag("routine-editor-name").assertIsDisplayed()
        assertEquals(
            listOf(
                """ {"change":"mode","mode":"each"}""",
                """ {"change":"list","list":"l2"}""",
            ),
            changes,
        )
    }

    // @feature:habits.chores
    @Test
    fun who_takes_turns_is_sent() {
        open(2, "placeEditors")
        rule.onNodeWithTag("routine-editor-who").performScrollTo().performClick()
        rule.onNodeWithTag("routine-editor-who-one").performClick()
        rule.onNodeWithTag("routine-editor-turn-me").performClick()
        assertEquals(
            listOf(
                """ {"change":"who","mode":"one"}""",
                """ {"change":"turn","person":"me","on":false}""",
            ),
            changes,
        )
    }

    // @feature:habits.chores
    @Test
    fun the_last_one_in_the_turns_cant_be_switched_off() {
        open(3, "placeEditors")
        rule.onNodeWithTag("routine-editor-who").performScrollTo().performClick()
        rule.onNodeWithTag("routine-editor-turn-u2").assertIsNotEnabled()
        rule.onNodeWithTag("routine-editor-turn-me").assertIsEnabled()
    }
}
