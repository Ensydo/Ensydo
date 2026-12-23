package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.DraftLine
import com.ensydo.nativeapp.NewTaskDraft
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/**
 * A new task's card (the +'s) is the same card as an open task's (Xy5okTUc): its notes, the
 * band's checklist toggle and the checklist, written on it and added with the task (the web's
 * NewTaskDraft `submit`).
 */
@OptIn(ExperimentalTestApi::class)
class NewTaskCardTest : NotesComposeTest() {
    private val added = mutableListOf<Pair<String, NewTaskDraft>>()
    private val again = mutableListOf<String>()
    private var closed = false

    private fun show(chains: Boolean = false, note: Boolean = false, files: Int = 0) = rule.setContent {
        EnsydoTheme {
            TaskCardOverlay(
                req = CardRequest(null, CardOrigin.Plus(Offset(360f, 800f)), note = note),
                listName = "Inbox",
                inInbox = true,
                rowRect = { null },
                onSave = {},
                onSaveNew = { title, _, draft -> added.add(title to draft) },
                onAddAgain = if (chains) ({ title, _, _, _ -> again += title }) else null,
                onRename = { _, _ -> },
                notesCore = FakeNotesCore(),
                onDone = { closed = true },
                onCheckOff = {},
                onUncheck = {},
                draftFiles = files,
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
            listOf("Shop" to NewTaskDraft("md1", true, listOf(DraftLine("d1", "Bread"), DraftLine("d0", "Oat milk", true)), unnamed = "Unnamed task")),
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

    private fun shiftEnter() = rule.onNodeWithTag("new-task-input").performKeyInput {
        keyDown(Key.ShiftLeft)
        pressKey(Key.Enter)
        keyUp(Key.ShiftLeft)
    }

    // Shift+Enter on a keyboard: added for the next card to follow (once, pressed again before it
    // comes); the card itself isn't closed by it.
    // @feature:tasks.add-again
    @Test
    fun shiftEnterAddsItForTheNextOne() {
        show(chains = true)
        rule.onNodeWithTag("new-task-input").performTextInput("Rent a car")
        shiftEnter()
        await { again.isNotEmpty() }
        shiftEnter()
        rule.waitForIdle()
        assertEquals(listOf("Rent a car"), again)
        assertEquals(emptyList<Pair<String, NewTaskDraft>>(), added)
        assertFalse(closed)
    }

    // Where tasks don't chain (a view, a note's card), Shift+Enter is Enter: added, closed.
    // @feature:tasks.add-again
    @Test
    fun shiftEnterWithoutAChainIsEnter() {
        show(chains = false)
        rule.onNodeWithTag("new-task-input").performTextInput("Water the plants")
        shiftEnter()
        await { added.isNotEmpty() }
        assertEquals("Water the plants", added.single().first)
        assertEquals(emptyList<String>(), again)
    }

    // Shift+Enter with nothing typed: it closes, adding nothing (the web's `submit` returning false).
    // @feature:tasks.add-again
    @Test
    fun shiftEnterWithNothingTypedCloses() {
        show(chains = true)
        await { count("new-task-input") > 0 }
        shiftEnter()
        await { closed }
        assertEquals(emptyList<String>(), again)
    }

    // + held, Note: a note's card, its notes' placeholder a note's.
    // @feature:tasks.add-hold-menu @feature:notes.add
    @Test
    fun aNewNotesCardIsANotes() {
        show(note = true)
        await { count("notes-row-0") > 0 }
        rule.onNodeWithText("Write your note…").assertExists()
    }

    // Files on it but no title: added as "Unnamed task" (the web's `submit`), a note as "Unnamed note".
    // @feature:tasks.add-card-picks
    @Test
    fun filesWithoutATitleAreAdded() {
        show(note = true, files = 2)
        await { count("new-task-input") > 0 }
        rule.onNodeWithTag("new-task-save").performClick()
        await { added.isNotEmpty() }
        val (title, draft) = added.single()
        assertEquals("", title)
        assertEquals(2, draft.files)
        assertEquals("Unnamed note", draft.unnamed)
    }

    // With nothing on it at all, Enter only closes it.
    // @feature:tasks.add-card-picks
    @Test
    fun anEmptyCardAddsNothing() {
        show()
        await { count("new-task-input") > 0 }
        rule.onNodeWithTag("new-task-input").performImeAction()
        await { closed }
        assertEquals(emptyList<Pair<String, NewTaskDraft>>(), added)
    }

    // ✓ twice while its card closes: added once.
    // @feature:tasks.add-card-picks
    @Test
    fun savedTwiceItsAddedOnce() {
        show(files = 1)
        await { count("new-task-input") > 0 }
        rule.mainClock.autoAdvance = false
        repeat(2) { rule.onNodeWithTag("new-task-save").performClick() }
        rule.mainClock.autoAdvance = true
        await { closed }
        assertEquals(1, added.size)
    }
}
