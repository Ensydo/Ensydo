package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import org.junit.Assert.assertEquals
import org.junit.Test

/** An open card closes when its task is gone (QYn13PtO), as the web's details do. */
class WhenGoneTest : NotesComposeTest() {
    private var state by mutableStateOf<ScreenState<String>>(ScreenState.Loading)
    private var gone = 0

    private fun to(s: ScreenState<String>) {
        rule.runOnIdle { state = s }
        rule.waitForIdle()
    }

    // @feature:tasks.delete
    @Test
    fun onlyWhatWasThereCanGo() {
        rule.setContent { WhenGone(state) { gone++ } }
        // A new task's card, open before the core has it; then the core starting again.
        to(ScreenState.Missing)
        to(ScreenState.Ready("a"))
        to(ScreenState.Ready("b"))
        to(ScreenState.Loading)
        assertEquals(0, gone)
        to(ScreenState.Missing)
        assertEquals(1, gone)
    }

    /** Deleted elsewhere while Android had ended the app: the card that came back stayed open on nothing (8nq2R9Xq). */
    // @feature:tasks.delete
    @Test
    fun aCardThatCameBackGoesWithoutItsTask() {
        rule.setContent { WhenGone(state, had = true) { gone++ } }
        assertEquals(0, gone)
        to(ScreenState.Missing)
        assertEquals(1, gone)
    }
}
