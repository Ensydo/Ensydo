package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalDev
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** A Routines page with no routine at all. */
internal val noRoutines = sampleRoutines.copy(groups = emptyList(), archived = emptyList(), any = false)

/** The page without routines: three ideas, each opening the editor filled in, only with the new bar's switch. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class RoutineIdeasComposeTest : NotesComposeTest() {
    private val opened = mutableListOf<RoutineEditing>()

    private fun show(on: Boolean, model: RoutinesModel = noRoutines) {
        val ui = Chrome().apply { openRoutineEditor = { opened += it } }
        rule.setContent {
            CompositionLocalProvider(LocalDev provides DevState().with(DevSwitches.BarTrial, on)) {
                EnsydoTheme { RoutinesContent(ScreenState.Ready(model), ui, rememberLazyListState()) {} }
            }
        }
    }

    // @feature:habits.create
    @Test
    fun an_idea_opens_the_editor_filled_in() {
        show(on = true)
        rule.onNodeWithText("No routines yet").assertIsDisplayed()
        for (id in listOf("read", "plants", "stretch")) rule.onNodeWithTag("routine-idea-$id").assertIsDisplayed().performClick()
        assertEquals(
            listOf(
                RoutineGiven("Read", "book-open", "blue", GivenTimes(1, "day")),
                RoutineGiven("Water the plants", "sprout", "green", GivenTimes(2, "week")),
                RoutineGiven("Stretch", "dumbbell", "violet", GivenTimes(1, "day")),
            ).map { RoutineEditing.New(given = it) },
            opened,
        )
    }

    // @feature:habits.page
    @Test
    fun without_the_switch_the_page_is_as_it_was() {
        show(on = false)
        rule.onNodeWithTag("routine-ideas").assertDoesNotExist()
        rule.onNodeWithText("All your routines in one view").assertIsDisplayed()
    }

    // @feature:habits.page
    @Test
    fun with_routines_there_are_no_ideas() {
        show(on = true, model = sampleRoutines)
        rule.onNodeWithTag("routine-ideas").assertDoesNotExist()
        rule.onNodeWithText("All your routines in one view").assertIsDisplayed()
    }
}
