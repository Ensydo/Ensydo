package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.list.OftenBought
import org.junit.Assert.assertEquals
import org.junit.Test

/** The list ⋮'s Shopping list, and what's often bought under such a list. */
class ShoppingListRowTest : NotesComposeTest() {
    // @feature:lists.shopping
    @Test
    fun itSaysWhetherItsOnAndTurnsIt() {
        var on by mutableStateOf(false)
        rule.setContent { EnsydoTheme { Column { ShoppingListRow(on) { on = it } } } }
        rule.onNodeWithTag("list-shopping").assertIsOff().performClick()
        rule.onNodeWithTag("list-shopping").assertIsOn().performClick()
        rule.onNodeWithTag("list-shopping").assertIsOff()
    }

    // @feature:lists.shopping
    @Test
    fun aTapPutsItOnTheListAgain() {
        val added = mutableListOf<String>()
        rule.setContent { EnsydoTheme { Column { OftenBought(listOf("Butter", "Eggs"), { added += it }) } } }
        rule.onNodeWithTag("often-Eggs").performClick()
        rule.waitForIdle()
        assertEquals(listOf("Eggs"), added)
        // What TalkBack reads: the action, not only the word.
        rule.onNodeWithContentDescription("Add Butter again").assertExists()
    }
}
