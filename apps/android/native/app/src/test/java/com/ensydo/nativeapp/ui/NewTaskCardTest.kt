package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.DraftLine
import com.ensydo.nativeapp.NewTaskDraft
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.tips.Tips
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch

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
    private var inbox = true

    private fun show(chains: Boolean = false, note: Boolean = false, files: Int = 0, checklist: ((String) -> String?)? = null) = rule.setContent {
        EnsydoTheme {
            TaskCardOverlay(
                req = CardRequest(null, CardOrigin.Plus(Offset(360f, 800f)), note = note),
                listName = "Inbox",
                inInbox = true,
                rowRect = { null },
                onSave = {},
                mayAdd = { inbox },
                onSaveNew = { title, _, draft -> added.add(title to draft) },
                onAddAgain = if (chains) ({ title, _, _, _ -> again += title }) else null,
                onRename = { _, _ -> },
                notesCore = FakeNotesCore(),
                onDone = { closed = true },
                onCheckOff = {},
                onUncheck = {},
                draftFiles = files,
                onDraftChecklist = checklist,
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
        toggle()
        // (It comes on once the notes have settled and the core has answered, off the main thread, which being idle doesn't wait for.)
        await { count("checklist-add") > 0 }
        rule.onNodeWithTag("checklist-add").performTextInput("Oat milk")
        rule.onNodeWithTag("checklist-add").enterAsText()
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

    // Enter in a line of a new task's checklist, as on a task's card: one below it, added in its place, no empty one with it (5o1XdPt2).
    // @feature:tasks.checklist-enter
    @Test
    fun enterInALineAddsOneBelowIt() {
        show()
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("new-task-input").performTextInput("Shop")
        toggle()
        await { count("checklist-add") > 0 }
        line("Oat milk")
        line("Bread")
        rule.onNodeWithTag("checklist-text-d0").performClick()
        rule.onNodeWithTag("checklist-text-d0").enterAsText()
        rule.waitForIdle()
        val typing = { rule.onNode(androidx.compose.ui.test.isFocused() and androidx.compose.ui.test.hasSetTextAction()) }
        typing().performTextInput("Butter")
        typing().enterAsText()
        rule.waitForIdle()
        rule.onNodeWithTag("new-task-save").performClick()
        await { added.isNotEmpty() }
        assertEquals(listOf("Oat milk", "Butter", "Bread"), added.single().second.checklist.map { it.text })
    }

    // The first checklist ever may be a new task's: explained there too (as the web's NewTaskDraft).
    // @feature:onboarding.tips
    @Test
    fun itsChecklistAsksForItsExplanation() {
        val asked = mutableListOf<org.json.JSONObject>()
        Tips.clear()
        Tips.attach { build -> asked += build(); true }
        try {
            show()
            await { count("notes-row-0") > 0 }
            toggle()
            await { asked.any { it.getString("event") == "explain" } }
            val e = asked.single { it.getString("event") == "explain" }
            assertEquals("no task of its own yet", "explain-checklist" to "", e.getString("id") to e.getString("task"))
        } finally {
            Tips.clear()
        }
    }

    // No list for it yet (an account before its first sync, a1jkqT0O): it stays, with what's written, until there is one.
    // @feature:tasks.add
    // @feature:tasks.add-again
    @Test
    fun withNoInboxYetTheCardStaysWithItsText() {
        inbox = false
        show(chains = true)
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("new-task-input").performTextInput("Shop")
        rule.onNodeWithTag("new-task-save").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("new-task-input").performKeyInput { keyDown(Key.ShiftLeft); pressKey(Key.Enter); keyUp(Key.ShiftLeft) }
        rule.waitForIdle()
        assertFalse(closed)
        assertEquals(emptyList<Any>(), added + again)
        rule.onNodeWithText("Shop").assertExists()
        inbox = true
        rule.onNodeWithTag("new-task-save").performClick()
        await { closed }
        assertEquals(listOf("Shop"), added.map { it.first })
    }

    private fun toggle() {
        rule.onNodeWithTag("checklist-toggle").performClick()
        rule.waitForIdle()
    }

    private fun line(text: String) {
        rule.onNodeWithTag("checklist-add").performTextInput(text)
        rule.onNodeWithTag("checklist-add").enterAsText()
        rule.waitForIdle()
    }

    // The checklist switched off: its lines go into the notes and are added with them, the one still
    // being typed too; switched on again, they're its lines again. Nothing typed is lost.
    // @feature:tasks.checklist-mode
    @Test
    fun theChecklistSwitchedOffLeavesItsLinesInTheNotes() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        RealCore(emptyMap()).use { core ->
            show(checklist = core::draftChecklist)
            await { count("notes-row-0") > 0 }
            rule.onNodeWithTag("new-task-input").performTextInput("Shop")
            toggle()
            await { count("checklist-add") > 0 }
            line("Oat milk")
            rule.onNodeWithTag("checklist-check-d0").performClick()
            rule.onNodeWithTag("checklist-add").performTextInput("Bread")
            toggle()
            await { count("checklist") == 0 }
            toggle()
            await { count("checklist") > 0 }
            rule.onNodeWithText("Bread").assertExists()
            rule.onNodeWithText("Oat milk").assertExists()
            toggle()
            await { count("checklist") == 0 }
            rule.onNodeWithTag("new-task-save").performClick()
            await { added.isNotEmpty() }
            assertEquals(listOf("Shop" to NewTaskDraft("- [ ] Bread\n- [x] Oat milk", false, emptyList(), unnamed = "Unnamed task")), added)
        }
    }

    // A line added while the core is still asked goes into the notes too.
    // @feature:tasks.checklist-mode
    @Test
    fun aLineAddedWhileTheChecklistGoesOffIsKept() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        RealCore(emptyMap()).use { core ->
            val answer = CountDownLatch(1)
            show(checklist = { input -> if ("\"on\":false" in input) answer.await(); core.draftChecklist(input) })
            await { count("notes-row-0") > 0 }
            toggle()
            await { count("checklist-add") > 0 }
            line("Oat milk")
            toggle()
            line("Bread")
            answer.countDown()
            await { count("checklist") == 0 }
            rule.onNodeWithTag("new-task-save").performClick()
            await { added.isNotEmpty() }
            assertEquals("- [ ] Oat milk\n- [ ] Bread", added.single().second.body)
        }
    }

    // No answer from the core: the checklist stays, rather than hiding lines that wouldn't be added.
    // @feature:tasks.checklist-mode
    @Test
    fun withoutAnAnswerAChecklistWithLinesStaysOn() {
        show()
        await { count("notes-row-0") > 0 }
        toggle()
        await { count("checklist-add") > 0 }
        line("Oat milk")
        toggle()
        repeat(5) { rule.waitForIdle(); Thread.sleep(20) }
        rule.onNodeWithTag("new-task-save").performClick()
        await { added.isNotEmpty() }
        assertEquals(listOf("Oat milk"), added.single().second.checklist.map { it.text })
        assertEquals(true, added.single().second.checklistMode)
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

    // Its button does the same by touch: there where tasks chain, nothing to tap until there's a title.
    // @feature:tasks.add-again
    @Test
    fun theAgainButtonAddsItForTheNextOne() {
        show(chains = true)
        await { count("new-task-again") > 0 }
        rule.onNodeWithTag("new-task-again").assertIsNotEnabled()
        rule.onNodeWithTag("new-task-input").performTextInput("  ")
        rule.onNodeWithTag("new-task-again").assertIsNotEnabled()
        rule.onNodeWithTag("new-task-input").performTextInput("Rent a car")
        rule.onNodeWithTag("new-task-again").assertIsEnabled().performClick()
        await { again.isNotEmpty() }
        // (The title still has the focus: the keyboard has no reason to go.)
        rule.onNodeWithTag("new-task-input").assertIsFocused()
        assertEquals(listOf("Rent a car"), again)
        assertEquals(emptyList<Pair<String, NewTaskDraft>>(), added)
        assertFalse(closed)
    }

    // It and ✓ together add it once.
    // @feature:tasks.add-again
    @Test
    fun theAgainButtonAndSaveAddItOnce() {
        show(chains = true)
        rule.onNodeWithTag("new-task-input").performTextInput("Rent a car")
        await { count("new-task-again") > 0 }
        rule.onNodeWithTag("new-task-again").performClick()
        await { again.isNotEmpty() }
        rule.onNodeWithTag("new-task-save").performClick()
        await { closed }
        assertEquals(listOf("Rent a car"), again)
        assertEquals(emptyList<Pair<String, NewTaskDraft>>(), added)
    }

    // @feature:tasks.add-again
    @Test
    fun withoutAChainThereIsNoAgainButton() {
        show(chains = false)
        rule.onNodeWithTag("new-task-input").performTextInput("Water the plants")
        await { count("new-task-save") > 0 }
        assertEquals(0, count("new-task-again"))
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
