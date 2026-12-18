package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.DraftLine
import com.ensydo.nativeapp.NewTaskDraft
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A new task's card (the +'s) is the same card as an open task's (Xy5okTUc): its notes, the
 * band's checklist toggle and the checklist, written on it and added with the task (the web's
 * NewTaskDraft `submit`).
 */
class NewTaskCardTest : NotesComposeTest() {
    private val added = mutableListOf<Pair<String, NewTaskDraft>>()

    private fun show() = rule.setContent {
        EnsydoTheme {
            TaskCardOverlay(
                req = CardRequest(null, CardOrigin.Plus(Offset(360f, 800f))),
                listName = "Inbox",
                inInbox = true,
                rowRect = { null },
                onSave = {},
                onSaveNew = { title, _, draft -> added += title to draft },
                onRename = { _, _ -> },
                notesCore = FakeNotesCore(),
                onDone = {},
                onCheckOff = {},
                onUncheck = {},
            )
        }
    }

    // @feature:tasks.add
    @Test
    fun itsNotesAndChecklistAreAddedWithIt() {
        show()
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("new-task-input").performTextInput("Shop")
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        rule.onNodeWithTag("checklist-toggle").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("checklist-add").performTextInput("Oat milk")
        rule.onNodeWithTag("checklist-add").performImeAction()
        rule.onNodeWithTag("checklist-add").performTextInput("Bread")
        rule.waitForIdle()
        rule.onNodeWithTag("checklist-check-d0").performClick()
        rule.onNodeWithTag("new-task-save").performClick()
        await { added.isNotEmpty() }
        assertEquals(
            listOf("Shop" to NewTaskDraft("md1", true, listOf(DraftLine("d1", "Bread"), DraftLine("d0", "Oat milk", true)))),
            added,
        )
    }

    // ✓ right after a keystroke in the notes: the edit, still being answered, is added too.
    // @feature:tasks.add
    @Test
    fun theLastKeystrokeInItsNotesIsAddedToo() {
        show()
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("new-task-input").performTextInput("Shop")
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        rule.onNodeWithTag("new-task-save").performClick()
        await { added.isNotEmpty() }
        assertEquals("md1", added.single().second.body)
    }
}
