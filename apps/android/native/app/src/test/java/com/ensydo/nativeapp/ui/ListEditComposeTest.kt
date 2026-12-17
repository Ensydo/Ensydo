package com.ensydo.nativeapp.ui

import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test

/** New list and Edit list's sheet: what Create and Save hand on. */
class ListEditComposeTest : NotesComposeTest() {
    private val saved = mutableListOf<Pair<String, Boolean>>()
    private val looks = mutableListOf<Pair<String?, String?>>()
    private val changed = mutableListOf<Pair<Boolean, Boolean>>()

    private fun show(name: String?, color: String? = null, icon: String? = null) {
        rule.setContent {
            EnsydoTheme {
                ListEditBody(name, color, icon) { n, board, c, i ->
                    saved += n to board
                    looks += c?.value to i?.value
                    changed += (c != null) to (i != null)
                }
            }
        }
    }

    // @feature:lists.create
    @Test
    fun newListTakesItsNameAndBoard() {
        show(null)
        rule.onNodeWithTag("list-name").performTextInput("Groceries")
        rule.onNodeWithTag("list-kind-board").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf("Groceries" to true), saved)
    }

    // @feature:lists.edit
    @Test
    fun editStartsFromTheNameAndHasNoKind() {
        show("Work")
        rule.onNodeWithTag("list-name").performTextInput("Home ")
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf("Home Work" to false), saved)
        assertEquals(0, count("list-kind-board"))
    }

    // @feature:lists.create
    @Test
    fun aNewListStartsWithTheColourItWasGiven() {
        show(null, color = "teal")
        rule.onNodeWithTag("list-save").performClick()
        // Unchanged: the shell sends the core's fresh colour
        assertEquals(listOf(false to false), changed)
    }

    // @feature:lists.edit
    @Test
    fun theTileOpensIconAndColourAndSaveTakesWhatWasPicked() {
        show("Work", color = "red", icon = "lucide:house")
        rule.onNodeWithTag("list-icon-button").performClick()
        rule.onNodeWithTag("color-swatches").assertExists()
        rule.onNodeWithTag("color-sage").performClick()
        rule.onNodeWithTag("icon-reset").performClick()
        rule.onNodeWithTag("list-icon-done").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<Pair<String?, String?>>("sage" to null), looks)
        assertEquals(listOf(true to true), changed)
    }

    // @feature:lists.edit
    @Test
    fun aRenameAloneLeavesTheLooksAsTheyAre() {
        show("Work")
        rule.onNodeWithTag("list-name").performTextInput("Home ")
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf(false to false), changed)
    }

    // @feature:lists.edit
    @Test
    fun noColourTakesItAway() {
        show("Work", color = "red")
        rule.onNodeWithTag("list-icon-button").performClick()
        rule.onNodeWithTag("color-none").performClick()
        rule.onNodeWithTag("list-icon-done").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<Pair<String?, String?>>(null to null), looks)
        assertEquals(listOf(true to false), changed)
    }
}
