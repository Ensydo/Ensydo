package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.routines.RoutineGiven
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalDev
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** [repeatCard] every week on Monday and Wednesday, which a routine can have (the core's `routine`). */
internal val routineCard = repeatCard.replace("\"interval\":2", "\"interval\":1").replace("\"nextLine\":\"dates\"", "\"nextLine\":\"dates\",\"routine\":true")

/** "Make it a routine" on a task's Repeat page, only with the new bar's switch. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class MakeRoutineTest : NotesComposeTest() {
    /** What happened, in order: a task's edit, the picker closing, the routine editor opening. */
    private val happened = mutableListOf<Any>()

    private fun show(card: String, on: Boolean = true, page: WhenPage = WhenPage.Repeat) {
        val model = WhenModel.parse(JSONObject(card))
        rule.setContent {
            CompositionLocalProvider(
                LocalDev provides DevState().with(DevSwitches.BarTrial, on),
                LocalMakeRoutine provides { happened += it },
            ) {
                EnsydoTheme { Column { WhenContent(model, page, { happened += it }, { happened += "closed" }) } }
            }
        }
    }

    // @feature:habits.create
    @Test
    fun it_opens_the_editor_with_the_title_and_repeat_and_leaves_the_task() {
        show(routineCard)
        rule.onNodeWithTag("repeat-page").assertIsDisplayed()
        rule.onNodeWithTag("make-routine").assertIsDisplayed().performClick()
        val repeat = WhenModel.parse(JSONObject(routineCard)).repeat
        assertEquals(listOf(1, listOf(1, 3)), listOf(repeat?.interval, repeat?.days))
        assertEquals(listOf("closed", RoutineGiven("Water the plants", repeat = repeat)), happened)
    }

    // @feature:habits.create
    @Test
    fun without_a_repeat_its_not_there() {
        show(emptyCard)
        rule.onNodeWithTag("make-routine").assertDoesNotExist()
    }

    // @feature:habits.create
    @Test
    fun a_rhythm_no_routine_can_have_doesnt_offer_it() {
        // Every 2 weeks on Monday and Wednesday.
        show(repeatCard)
        rule.onNodeWithTag("repeat-page").assertIsDisplayed()
        rule.onNodeWithTag("make-routine").assertDoesNotExist()
    }

    // @feature:tasks.repeat
    @Test
    fun without_the_switch_its_not_there() {
        show(routineCard, on = false)
        rule.onNodeWithTag("repeat-page").assertIsDisplayed()
        rule.onNodeWithTag("make-routine").assertDoesNotExist()
    }

    // @feature:tasks.repeat
    @Test
    fun only_the_repeat_page_has_it() {
        show(routineCard, page = WhenPage.Main)
        rule.onNodeWithTag("make-routine").assertDoesNotExist()
    }

    // @feature:tasks.repeat
    @Test
    fun without_a_title_its_not_there() {
        show(titled(""))
        rule.onNodeWithTag("make-routine").assertDoesNotExist()
    }

    // @feature:tasks.repeat
    @Test
    fun only_a_task_with_a_title_has_one() {
        fun title(card: String) = WhenModel.parse(JSONObject(card)).title
        assertEquals("Water the plants", title(routineCard))
        assertEquals(null, title(titled("  ")))
        // Several tasks: no row's facts.
        assertEquals(null, title("""{"row":{},"picker":{"quick":[]}}"""))
        assertEquals(null, title("""{"row":{"title":"A note","kind":"note"},"picker":{}}"""))
    }

    private fun titled(title: String) = routineCard.replace("Water the plants", title)
}
