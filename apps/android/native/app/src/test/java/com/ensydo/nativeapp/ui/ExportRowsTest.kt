package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test

/** The ⋮ card's Copy & export (the web's Copies ▸ Duplicate, Save as template, Export as JSON / CSV) and an export's failure's note. */
class ExportRowsTest : NotesComposeTest() {
    // Copy & export (the web's list ⋯ `list-copies`): Duplicate, then the two exports, worded as
    // the web's, each sending its kind.
    // @feature:lists.export @feature:lists.duplicate @feature:lists.menu
    @Test
    fun theMenuOffersACopyJsonAndCsv() {
        val sent = mutableListOf<String>()
        rule.setContent { EnsydoTheme { Column { ListCopiesRow({ sent += "copy" }) { sent += it } } } }
        rule.onNodeWithText("Copy & export").performClick()
        rule.onNodeWithText("Export as JSON").assertExists()
        rule.onNodeWithTag("list-export-csv").performClick()
        rule.onNodeWithText("Copy & export").performClick()
        rule.onNodeWithTag("list-export-json").performClick()
        rule.onNodeWithText("Copy & export").performClick()
        rule.onNodeWithTag("list-duplicate").performClick()
        rule.waitForIdle()
        assertEquals(listOf("csv", "json", "copy"), sent)
    }

    // Save as template sits in Copy & export, after Duplicate (the web's Copies ▸ Save as template).
    // @feature:settings.templates
    @Test
    fun theMenuSavesTheListAsATemplate() {
        val sent = mutableListOf<String>()
        rule.setContent { EnsydoTheme { Column { ListCopiesRow({ sent += "copy" }, onSaveTemplate = { sent += "template" }) { sent += it } } } }
        rule.onNodeWithTag("list-copies").performClick()
        rule.onNodeWithText("Save as template").performClick()
        rule.waitForIdle()
        assertEquals(listOf("template"), sent)
    }

    // An archived list has no Duplicate (as on the web), only the exports.
    @Test
    fun anArchivedListHasNoCopy() {
        rule.setContent { EnsydoTheme { Column { ListCopiesRow(null) {} } } }
        rule.onNodeWithTag("list-copies").performClick()
        rule.onNodeWithTag("list-export-json").assertExists()
        assertEquals(0, count("list-duplicate"))
        // (and no Save as template where none is given)
        assertEquals(0, count("list-save-template"))
    }

    // An export that failed says so (the web's `export_failed`), with nothing to undo.
    // @feature:lists.export
    @Test
    fun aFailedExportIsANoteWithoutUndo() {
        val t = UndoToast(undo = 0, kind = "exportFailed", count = 0, call = "lists", note = true)
        rule.setContent { EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, 8.dp, onUndo = {}, onGone = {}) } } }
        rule.onNodeWithText("Couldn't export your data.").assertExists()
        assertEquals(0, count("undo-toast-undo"))
    }
}
