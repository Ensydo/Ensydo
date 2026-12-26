package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListOptions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.LocalDate
import java.util.Locale

/** + in a notebook or the Notes view makes a note at once (S0eHUMHo). */
@RunWith(RobolectricTestRunner::class)
class NewNoteTest {
    private fun list(id: String, notebook: Boolean, inbox: Boolean = false) =
        ListModel(id, "Ideas", ListOptions("none", "changed", "asc", DoneMode.Off, emptyList(), emptyList()), emptyList(), doneCount = 0, notebook = notebook, inbox = inbox)

    // @feature:notes.notebook
    @Test
    fun aNotebookAndTheNotesViewMakeTheNoteAtOnce() {
        val ui = Chrome()
        assertTrue(bookLayout(Route.View(Route.ViewKind.Notes), ui))
        assertFalse(bookLayout(Route.View(Route.ViewKind.Anytime), ui))
        ui.listShown = list("l1", notebook = false)
        assertFalse(bookLayout(Route.List("l1"), ui))
        ui.listShown = list("l1", notebook = true)
        assertTrue(bookLayout(Route.List("l1"), ui))
        // Another list's page (the notebook's still leaving): a card.
        assertFalse(bookLayout(Route.List("l2"), ui))
        assertFalse(bookLayout(Route.Today, ui))
        ui.listShown = list("in", notebook = true, inbox = true)
        assertTrue(bookLayout(Route.Inbox, ui))
    }

    @Test
    fun itsTitleIsNewNoteAndTheDate() {
        val day = LocalDate.of(2026, 10, 5)
        assertEquals("New note 2026-10-05", newNoteTitle("New note", "ymd", Locale.US, day))
    }

    // It opened as a task: with a check box, which completed the note.
    // @feature:notes.notebook
    @Test
    fun itsCardIsANotesAtOnce() {
        val card = newNoteCard("n1", "New note 12/23/26", "l1")
        assertEquals("note", card.task?.kind)
        assertTrue(card.selectTitle)
    }
}
