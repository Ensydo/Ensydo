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

    private fun show(name: String?) {
        rule.setContent { EnsydoTheme { ListEditBody(name) { n, board -> saved += n to board } } }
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
}
