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

/** The ⋮ card's Export (the web's Copies ▸ Export as JSON / CSV) and its failure's note. */
class ExportRowsTest : NotesComposeTest() {
    // Two rows, worded as the web's, each sending its kind.
    // @feature:lists.export
    @Test
    fun theMenuOffersJsonAndCsv() {
        val sent = mutableListOf<String>()
        rule.setContent { EnsydoTheme { Column { ExportRows { sent += it } } } }
        rule.onNodeWithText("Export as JSON").assertExists()
        rule.onNodeWithTag("list-export-csv").performClick()
        rule.onNodeWithTag("list-export-json").performClick()
        rule.waitForIdle()
        assertEquals(listOf("csv", "json"), sent)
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
