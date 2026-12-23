package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test

/** A shared list's Notifications in its ⋮ (the web's `list-notify`): the level it has, the four to pick from. */
class ListNotifyRowTest : NotesComposeTest() {
    private val picked = mutableListOf<String>()

    private fun show(level: String) = rule.setContent { EnsydoTheme { Column { ListNotifyRow(level) { picked += it } } } }

    // @feature:lists.notifications
    @Test
    fun itSaysTheLevelAndPicksAnother() {
        show("default")
        rule.onNodeWithText("As in Settings").assertExists()
        rule.onNodeWithTag("list-notify").performClick()
        rule.onNodeWithText("All activity").assertExists()
        rule.onNodeWithText("Only what concerns me").assertExists()
        rule.onNodeWithTag("list-notify-off").performClick()
        rule.waitForIdle()
        assertEquals(listOf("off"), picked)
    }

    // The level it has is checked; picking it again changes nothing.
    // @feature:lists.notifications
    @Test
    fun theLevelItHasSendsNothing() {
        show("mine")
        rule.onNodeWithTag("list-notify").performClick()
        rule.onNodeWithTag("list-notify-mine").performClick()
        rule.waitForIdle()
        assertEquals(emptyList<String>(), picked)
    }
}
