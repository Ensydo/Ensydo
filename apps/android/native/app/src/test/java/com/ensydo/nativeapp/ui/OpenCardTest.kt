package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.IntSize
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.CardLines
import com.ensydo.nativeapp.KeptDrafts
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.shared.Vault
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.withContext
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.util.concurrent.Executors
import javax.crypto.KeyGenerator

/** The open card stays open, with what's typed in it, when the phone is turned: the screen is built again around it. */
class OpenCardTest : NotesComposeTest() {
    private val task = TaskRow("t1", "Write the report", done = false, listId = "list")
    private var kept = OpenCard()
    private val renamed = mutableListOf<String>()
    private var turns by mutableIntStateOf(0)
    private val drafts = KeptDrafts(null, CoroutineScope(Dispatchers.Default))
    private val sent = mutableListOf<List<String>>()
    private var facts by mutableStateOf(CardFacts())
    private var checklist by mutableStateOf(CardChecklist())
    private val taps = mutableListOf<String>()
    private val subtasks = mutableListOf<String>()
    private var window by mutableStateOf(upright)
    private lateinit var ui: Chrome
    private val io = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val file = File.createTempFile("card", "lines").also { it.delete() }
    private var lines = CardLines({ file }, CoroutineScope(Dispatchers.Default), io)
    private var room by mutableStateOf<CardRoom?>(null)
    private var backOff by mutableStateOf(false)
    private var core: CardModel? by mutableStateOf(CardModel("Write the report", ""))
    private val ticked = mutableListOf<String>()

    @Before
    fun key() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    }

    @After
    fun noKey() {
        io.close()
        file.delete()
        Vault.testKey = null
    }
    private lateinit var life: Life

    private companion object {
        val upright = IntSize(1080, 2400)
    }

    private class Life : LifecycleOwner {
        override val lifecycle = LifecycleRegistry.createUnsafe(this).apply { currentState = Lifecycle.State.RESUMED }
    }

    /** App.kt's part of it: each turn has a [Chrome] and a lifecycle of its own, the view model stays. */
    private fun show(content: (@Composable () -> Unit) -> Unit = { rule.setContent(it) }) = content {
        EnsydoTheme {
            key(turns) {
                val chrome = remember { Chrome() }.also { ui = it }
                val owner = remember { Life() }.also { life = it }
                CompositionLocalProvider(LocalLifecycleOwner provides owner, LocalCardLines provides lines, LocalAddSubtask provides { parent, text -> subtasks += "$parent:$text" }) {
                    KeepCardOpen(chrome, kept, window)
                    chrome.card?.let { req ->
                        key(req.nonce) {
                            if (namedAgain(chrome, req, core))
                            TaskCardOverlay(
                                req = req, room = room, backOff = backOff, listName = "Inbox", inInbox = true, rowRect = { null }, onSave = {}, onSaveNew = { _, _, draft -> sent.add(draft.checklist.map { it.text }) },
                                kept = remember { if (req.task == null) KeptDraftCard(drafts, "inbox", null) else null },
                                onRename = { t, title -> kept.renamed(t.id, title); renamed += title },
                                notesCore = FakeNotesCore(), facts = facts, checklist = checklist, onChecklist = { t, tap -> taps += "${t.id}:$tap" }, onDone = { chrome.card = null }, onCheckOff = { ticked += it }, onUncheck = {},
                            )
                        }
                    }
                }
            }
        }
    }

    private fun open(card: CardRequest?) {
        rule.runOnIdle { ui.card = card }
        rule.waitForIdle()
    }

    private fun hear(title: String) {
        rule.runOnIdle { facts = CardFacts(title = title) }
        rule.waitForIdle()
    }

    private fun leave() = rule.runOnIdle { life.lifecycle.let { (it as LifecycleRegistry).currentState = Lifecycle.State.CREATED } }

    private fun turn(to: IntSize = window) {
        leave()
        window = to
        rule.runOnIdle { turns++ }
        rule.waitForIdle()
    }

    private fun title() = rule.onNodeWithTag("card-title").fetchSemanticsNode().config[SemanticsProperties.EditableText].text

    // @feature:tasks.open-details
    @Test
    fun turningThePhoneKeepsTheCardAndItsTypedTitle() {
        show()
        open(CardRequest(task, CardOrigin.None, more = true))
        rule.onNodeWithTag("card-title").performTextReplacement("Write the summary")
        turn()
        assertEquals(listOf("Write the summary"), renamed)
        assertEquals("t1", ui.card?.task?.id)
        assertEquals(false, ui.card?.more)
        assertEquals("Write the summary", title())
        // Turned back without a change: nothing is written again.
        turn()
        assertEquals("Write the summary", title())
        assertEquals(1, renamed.size)
    }

    /** It sat where a card from nowhere sits, far above its row, until it was closed (0UaJdGAV). */
    @Test
    fun turnedToTheSideAndBackTheCardStandsOnItsRowAgain() {
        show()
        val row = CardOrigin.Row(Rect(0f, 420f, 360f, 464f))
        open(CardRequest(task, row))
        val top = rule.onNodeWithTag("card-title").fetchSemanticsNode().boundsInRoot.top
        turn(IntSize(upright.height, upright.width))
        // The row's place upright says nothing about where it is now.
        assertEquals(CardOrigin.None, ui.card?.origin)
        turn(upright)
        assertEquals(row, ui.card?.origin)
        assertEquals(top, rule.onNodeWithTag("card-title").fetchSemanticsNode().boundsInRoot.top, 0.5f)
        // Another card has a place of its own.
        open(CardRequest(task, CardOrigin.None))
        turn()
        assertEquals(CardOrigin.None, ui.card?.origin)
    }

    /** The phone turned, unfolded or split: the window changes around the open card, which stays the same one. */
    // @feature:tasks.open-details
    @Test
    fun aWindowThatChangesKeepsWhatsTypedAndPutsTheCardWhereItBelongs() {
        show()
        val row = CardOrigin.Row(Rect(0f, 420f, 360f, 464f))
        open(CardRequest(task, row))
        val nonce = ui.card?.nonce
        rule.onNodeWithTag("card-title").performTextReplacement("Write the summary")
        rule.runOnIdle { window = IntSize(upright.height, upright.width) }
        rule.waitForIdle()
        assertEquals(CardOrigin.None, ui.card?.origin)
        assertEquals("Write the summary", title())
        rule.runOnIdle { window = upright }
        rule.waitForIdle()
        assertEquals(row, ui.card?.origin)
        assertEquals(nonce, ui.card?.nonce)
        assertEquals("Write the summary", title())
        // Never closed on the way, so nothing was saved by it.
        assertEquals(emptyList<String>(), renamed)
    }

    private val beside = CardRoom(beside = true, left = 120f, right = 300f, column = 110f)

    /** Unfolded, folded, split and turned while the title and a subtask are being written: the same card, over the list or beside it, with every letter. */
    // @feature:tasks.open-details
    @Test
    fun movingBetweenOverAndBesideTheListKeepsEveryLetter() {
        show()
        open(CardRequest(task, CardOrigin.None))
        rule.onNodeWithTag("card-title").performTextReplacement("Write")
        val nonce = ui.card?.nonce
        var text = "Write"
        for ((i, at) in listOf(beside, null, CardRoom(true, 150f, 320f, 140f), beside, null, beside).withIndex()) {
            rule.runOnIdle {
                room = at
                window = IntSize(1000 + i, 2000)
            }
            rule.waitForIdle()
            assertEquals(text, title())
            rule.onNodeWithTag("card-title").performTextInput("$i")
            text += "$i"
            assertEquals(text, title())
            rule.onNodeWithTag("card-title").assertIsFocused()
        }
        assertEquals(nonce, ui.card?.nonce)
        rule.onNodeWithTag("card-close").performClick()
        rule.waitForIdle()
        assertNull(ui.card)
        assertEquals(text, renamed.last())
    }

    @Test
    fun besideTheListItStandsInItsColumnAndNothingLiesOverTheList() {
        room = beside
        show()
        open(CardRequest(task, CardOrigin.Row(Rect(0f, 420f, 360f, 464f))))
        rule.onNodeWithTag("card-veil").assertDoesNotExist()
        val at = rule.onNodeWithTag("card-surface").fetchSemanticsNode().boundsInRoot
        assertEquals(beside.left, at.left, 1f)
        assertEquals(beside.right, at.right, 1f)
        // Its pane is the panel's alone: one over the whole window hides the list from TalkBack.
        val pane = rule.onNode(androidx.compose.ui.test.SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsProperties.PaneTitle)).fetchSemanticsNode().boundsInRoot
        assertEquals(at, pane)
        // Over the list again: closed by the × no more.
        rule.runOnIdle { room = null }
        rule.waitForIdle()
        rule.onNodeWithTag("card-veil").assertExists()
        rule.onNodeWithTag("card-close").assertDoesNotExist()
    }

    /** Ticked beside the list it stays open, and shows it before the core has answered. */
    // @feature:tasks.complete
    @Test
    fun tickedBesideTheListItStaysOpen() {
        room = beside
        show()
        open(CardRequest(task, CardOrigin.None))
        rule.onNodeWithTag("card-check").performClick()
        rule.onNodeWithTag("card-check").assertIsOn()
        assertEquals(listOf("t1"), ticked)
        assertEquals("t1", ui.card?.task?.id)
    }

    /** Another task tapped in the list while this one's title is being written. */
    // @feature:tasks.open-details
    @Test
    fun anotherTaskTakesItsPlaceAndTheTitleIsSaved() {
        room = beside
        show()
        ui.columns = 2
        open(CardRequest(task, CardOrigin.None))
        rule.onNodeWithTag("card-title").performTextReplacement("Write the summary")
        open(CardRequest(TaskRow("t2", "Another", done = false, listId = "list"), CardOrigin.None))
        assertEquals(listOf("Write the summary"), renamed)
        assertEquals("Another", title())
    }

    /** Renamed, turned, then another text size: the card came back with the name it was opened with. */
    @Test
    fun aWindowThatChangesKeepsTheSavedTitleAndTheCardsHand() {
        val kept = OpenCard()
        val card = CardRequest(task, CardOrigin.None)
        kept.shows(card, upright)
        kept.renamed(task.id, "Write the summary")
        val moved = kept.moved(card, IntSize(upright.height, upright.width))
        kept.shows(moved, upright)
        assertEquals("Write the summary", kept.again(upright)?.task?.title)
        assertSame(card.hand, moved.hand)
    }

    /** Its place in the list goes with the screen: the card comes back as one from nowhere. */
    // @feature:tasks.add-drag-plus
    @Test
    fun aCardLetGoInTheListComesBackWithoutItsPlace() {
        show()
        val spot = Rect(8f, 300f, 404f, 344f)
        val place = PlusPlace(ui, PlusDrop(PlusSpot.End), spot, spot)
        open(CardRequest(null, CardOrigin.Spot(place)))
        turn()
        assertEquals(CardOrigin.None, ui.card?.origin)
        assertNull(ui.place)
    }

    /** Someone the list is shared with renames the task: the open card kept the old name, and saving wrote it back over theirs. */
    @Test
    fun aNewNameFromElsewhereShowsAndIsKept() {
        show()
        open(CardRequest(task, CardOrigin.None))
        hear("Write the long report")
        assertEquals("Write the long report", title())
        leave()
        assertEquals(emptyList<String>(), renamed)
        rule.runOnIdle { (life.lifecycle as LifecycleRegistry).currentState = Lifecycle.State.RESUMED }
        rule.onNodeWithTag("card-title").performTextInput(" now")
        leave()
        assertEquals(listOf("Write the long report now"), renamed)
    }

    /** The app ended by Android right after it was left: the title typed last was lost. */
    @Test
    fun aTitleIsSavedAfterAPauseInTyping() {
        show()
        open(CardRequest(task, CardOrigin.None))
        rule.onNodeWithTag("card-title").performTextReplacement("Write it now")
        rule.mainClock.advanceTimeBy(TITLE_SAVE_MS + 100)
        assertEquals(listOf("Write it now"), renamed)
    }

    @Test
    fun aNewNameFromElsewhereLeavesWhatsTypedAlone() {
        show()
        open(CardRequest(task, CardOrigin.None))
        rule.onNodeWithTag("card-title").performTextReplacement("Mine")
        hear("Theirs")
        assertEquals("Mine", title())
        leave()
        assertEquals(listOf("Mine"), renamed)
        // The save comes back, then their next name.
        hear("Mine")
        hear("Theirs again")
        assertEquals("Theirs again", title())
    }

    @Test
    fun aTitleTypedBackAfterLeavingTheAppIsSavedToo() {
        show()
        open(CardRequest(task, CardOrigin.None))
        rule.onNodeWithTag("card-title").performTextReplacement("Other")
        leave()
        rule.runOnIdle { (life.lifecycle as LifecycleRegistry).currentState = Lifecycle.State.RESUMED }
        rule.onNodeWithTag("card-title").performTextReplacement("Write the report")
        leave()
        rule.waitForIdle()
        assertEquals(listOf("Other", "Write the report"), renamed)
    }

    @Test
    fun aNewTasksCardStaysAndAClosedOneDoesnt() {
        show()
        open(CardRequest(null, CardOrigin.None, section = "s1", note = true, listen = true, text = "Call Anna tomorrow", still = true, full = 300f))
        turn()
        assertEquals("s1" to true, ui.card?.let { it.section to it.note })
        assertEquals(false, ui.card?.listen)
        // The example it began with doesn't come over what was typed since.
        assertEquals("", ui.card?.text)
        // (Nor does it fill the screen again, as the one before it did: Add and start another.)
        assertEquals(0f, ui.card?.full)
        open(null)
        turn()
        assertNull(ui.card)
    }

    /** Android ends the app in the background and it's opened again: only saved state is left (8nq2R9Xq). */
    private fun ended(restore: StateRestorationTester) {
        leave()
        val state = SavedStateHandle.createHandle(handle.savedStateProvider().saveState(), null)
        rule.runOnIdle {
            handle = state
            // A new process: what's on the device, read while the card is drawn already.
            lines = CardLines({ file }, CoroutineScope(Dispatchers.Default), io).also { it.load() }
            kept = OpenCard(state)
        }
        restore.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
    }

    /** Everything the saved state holds, as the system gets it. */
    private fun savedText(): String {
        val parcel = android.os.Parcel.obtain()
        try {
            parcel.writeBundle(handle.savedStateProvider().saveState())
            return parcel.marshall().let { String(it, Charsets.UTF_16LE) + String(it.drop(2).toByteArray(), Charsets.UTF_16LE) + String(it, Charsets.UTF_8) }
        } finally {
            parcel.recycle()
        }
    }

    private var handle = SavedStateHandle()

    private fun showSaved(): StateRestorationTester {
        kept = OpenCard(handle)
        return StateRestorationTester(rule).also { restore -> show { restore.setContent(it) } }
    }

    private fun typedIn(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().config[SemanticsProperties.EditableText].text

    // @feature:tasks.open-details
    @Test
    fun theOpenCardIsBackAfterTheAppWasEnded() {
        val restore = showSaved()
        open(CardRequest(task, CardOrigin.None, more = true))
        val nonce = ui.card?.nonce
        ended(restore)
        assertEquals("t1" to nonce, ui.card?.let { it.task?.id to it.nonce })
        assertEquals("Write the report", title())
        // Closed, it stays closed.
        open(null)
        ended(restore)
        assertNull(ui.card)
    }

    /** The system keeps the saved state in the clear: the open card is in it, nothing written is. */
    @Test
    fun nothingWrittenIsInTheSavedState() {
        checklist = CardChecklist(on = true, allowed = true)
        showSaved()
        open(CardRequest(task, CardOrigin.None))
        rule.onNodeWithTag("checklist-add").performClick()
        rule.onNodeWithTag("checklist-add").performTextInput("Butt")
        leave()
        savedText().let {
            assertTrue("the card is", "taskId" in it)
            assertFalse("its title", "report" in it)
            assertFalse("the line", "Butt" in it)
        }
        runBlocking { withContext(io) {} }
        assertTrue("the line, sealed", Vault.isSealed(file.readText()))
        val spot = CardRequest(null, CardOrigin.None, beside = Beside("t2", before = true, group = PlusGroup("tag", tag = "surgery")), still = true)
        rule.runOnIdle { kept.shows(spot, upright) }
        assertFalse("a tag", "surgery" in savedText())
        val again = OpenCard(SavedStateHandle.createHandle(handle.savedStateProvider().saveState(), null)).again(upright)
        assertEquals(spot.copy(back = true), again)
        // Not to be sealed, it isn't there at all.
        Vault.testKey = javax.crypto.spec.SecretKeySpec(ByteArray(3), "AES")
        assertFalse("a tag without a key", "surgery" in savedText())
        assertNull(OpenCard(SavedStateHandle.createHandle(handle.savedStateProvider().saveState(), null)).again(upright)?.beside)
    }

    /** Its title is the core's: until that has it, there's no empty one to type over. */
    @Test
    fun theCardWaitsForItsTitleAfterTheAppWasEnded() {
        val restore = showSaved()
        open(CardRequest(task, CardOrigin.None))
        core = null
        ended(restore)
        rule.onNodeWithTag("card-title").assertDoesNotExist()
        rule.runOnIdle { core = CardModel("Renamed meanwhile", "") }
        rule.waitForIdle()
        assertEquals("Renamed meanwhile", title())
        open(null)
        assertEquals(emptyList<String>(), renamed)
    }

    /** Signed out: neither the card nor the line comes back, for whoever signs in next. */
    @Test
    fun signingOutTakesTheLineAlong() {
        checklist = CardChecklist(on = true, allowed = true)
        val restore = showSaved()
        open(CardRequest(task, CardOrigin.None))
        rule.onNodeWithTag("checklist-add").performClick()
        rule.onNodeWithTag("checklist-add").performTextInput("Butt")
        rule.mainClock.advanceTimeBy(TITLE_SAVE_MS + 100)
        rule.runOnIdle { lines.signedOut() }
        // (The card still there a moment longer, typed in.)
        rule.onNodeWithTag("checklist-add").performTextInput("er")
        rule.mainClock.advanceTimeBy(TITLE_SAVE_MS + 100)
        open(null)
        runBlocking { withContext(io) {} }
        assertFalse(file.exists())
        ended(restore)
        assertNull(ui.card)
        open(CardRequest(task, CardOrigin.None))
        assertEquals("", typedIn("checklist-add"))
    }

    /** Killed right after typing, with no saved state at all: the line waits in its task. */
    // @feature:tasks.checklist
    @Test
    fun aLineIsBackInItsTaskAfterAKill() {
        checklist = CardChecklist(on = true, allowed = true)
        val restore = showSaved()
        open(CardRequest(task, CardOrigin.None))
        rule.onNodeWithTag("checklist-add").performClick()
        rule.onNodeWithTag("checklist-add").performTextInput("Butt")
        rule.mainClock.advanceTimeBy(TITLE_SAVE_MS + 100)
        rule.waitForIdle()
        handle = SavedStateHandle()
        kept = OpenCard(handle)
        ended(restore)
        // (Read while the page is drawn already: before that, no task has a line.)
        await { lines.value.value.isNotEmpty() }
        assertNull(ui.card)
        open(CardRequest(task.copy(id = "t2"), CardOrigin.None))
        assertEquals("", typedIn("checklist-add"))
        open(CardRequest(task, CardOrigin.None))
        assertEquals("Butt", typedIn("checklist-add"))
        rule.onNodeWithTag("checklist-add").performImeAction()
        rule.waitForIdle()
        runBlocking { withContext(io) {} }
        assertFalse("added, it's gone", file.exists())
    }

    /** Left while it closes: the tick is made at once, and the card isn't back open on the task. */
    // @feature:tasks.complete
    @Test
    fun leftWhileItClosesTheTickIsMadeAndTheCardStaysClosed() {
        showSaved()
        open(CardRequest(task, CardOrigin.None))
        // (Renamed first: the title is saved as it closes.)
        rule.onNodeWithTag("card-title").performTextReplacement("Write the summary")
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("card-check").performClick()
        rule.mainClock.advanceTimeBy(48)
        assertEquals(emptyList<String>(), ticked)
        rule.runOnUiThread { (life.lifecycle as LifecycleRegistry).currentState = Lifecycle.State.CREATED }
        assertEquals(listOf("t1"), ticked)
        // (What the system keeps now, the card still on its way out.)
        assertEquals("t1", ui.card?.task?.id)
        val state = rule.runOnUiThread { handle.savedStateProvider().saveState() }
        assertNull(OpenCard(SavedStateHandle.createHandle(state, null)).again(upright))
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(listOf("t1"), ticked)
    }

    /** A new task's card goes where it went. */
    @Test
    fun aNewTasksCardKeepsItsPlaceAfterTheAppWasEnded() {
        val card = CardRequest(
            null, CardOrigin.None, section = "s1", at = CalendarSpot("2027-01-04", 540, 600, quarter = true), note = true,
            beside = Beside("t2", before = true, group = PlusGroup("day", "2027-01-04", "list", 2, "home")), pinned = true, inbox = true, still = true,
        )
        val saved = SavedStateHandle()
        OpenCard(saved).shows(card, upright)
        val again = OpenCard(SavedStateHandle.createHandle(saved.savedStateProvider().saveState(), null)).again(upright)
        assertEquals(card.copy(back = true), again)
    }

    // The line comes back without the focus: closing the card adds it, once.
    // @feature:tasks.checklist
    @Test
    fun aChecklistLineIsBackAfterTheAppWasEndedAndAddedAsTheCardCloses() {
        checklist = CardChecklist(on = true, allowed = true)
        val restore = showSaved()
        open(CardRequest(task, CardOrigin.None))
        rule.onNodeWithTag("checklist-add").performClick()
        rule.onNodeWithTag("checklist-add").performTextInput("Butt")
        ended(restore)
        await { typedIn("checklist-add").isNotEmpty() }
        assertEquals("Butt", typedIn("checklist-add"))
        assertEquals(emptyList<String>(), taps)
        open(null)
        assertEquals(listOf("t1:Add(text=Butt)"), taps)
    }

    /** Turning the checklist off or Duplicate came before the line was added, and lost it. */
    // @feature:tasks.checklist
    @Test
    fun aChecklistLineBackAfterTheAppWasEndedIsAddedBeforeTheChecklistIsOff() {
        checklist = CardChecklist(on = true, allowed = true)
        val restore = showSaved()
        open(CardRequest(task, CardOrigin.None))
        rule.onNodeWithTag("checklist-add").performClick()
        rule.onNodeWithTag("checklist-add").performTextInput("Butt")
        ended(restore)
        await { typedIn("checklist-add").isNotEmpty() }
        rule.onNode(hasTestTag("checklist-toggle") and inSight).performClick()
        rule.waitForIdle()
        // (No `was`: this card is given no notes.)
        assertEquals(listOf("t1:Add(text=Butt)", "t1:Mode(on=false, body=, was=null)"), taps)
    }

    /** ✓ on a new task's card right after: the line goes with it. */
    // @feature:tasks.checklist
    @Test
    fun aNewTasksChecklistLineBackAfterTheAppWasEndedIsAddedWithIt() {
        val restore = showSaved()
        open(CardRequest(null, CardOrigin.None))
        rule.onNode(hasTestTag("checklist-toggle") and inSight).performClick()
        await { rule.onAllNodes(hasTestTag("checklist-add") and inSight).fetchSemanticsNodes().isNotEmpty() }
        rule.onNode(hasTestTag("checklist-add") and inSight).performTextInput("Butt")
        ended(restore)
        await { rule.onAllNodes(hasTestTag("checklist-add") and inSight).fetchSemanticsNodes().isNotEmpty() }
        await { typedIn("checklist-add").isNotEmpty() }
        assertEquals("Butt", typedIn("checklist-add"))
        // (✓ is there once there's a title.)
        rule.onNodeWithTag("new-task-input").performTextInput("Shop")
        rule.waitForIdle()
        rule.onNode(hasTestTag("new-task-save") and inSight).performClick()
        rule.waitForIdle()
        assertEquals(listOf(listOf("Butt")), sent)
    }

    // @feature:tasks.subtasks
    @Test
    fun aSubtaskIsBackAfterTheAppWasEndedAndAddedAsTheCardCloses() {
        val restore = showSaved()
        open(CardRequest(task, CardOrigin.None))
        rule.onNodeWithTag("detail-more").performClick()
        rule.waitForIdle()
        rule.onNode(hasTestTag("menu-subtask") and inSight, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("subtask-add").performClick()
        rule.onNodeWithTag("subtask-add").performTextInput("Pack the ba")
        ended(restore)
        await { typedIn("subtask-add").isNotEmpty() }
        assertEquals("Pack the ba", typedIn("subtask-add"))
        assertEquals(emptyList<String>(), subtasks)
        open(null)
        assertEquals(listOf("t1:Pack the ba"), subtasks)
    }

    /** Moved to another list it's another task there; the line goes on with the card (CardFollow.kt). */
    // @feature:tasks.move
    @Test
    fun aChecklistLineStaysAsItsTaskGoesToAnotherList() {
        checklist = CardChecklist(on = true, allowed = true)
        show()
        open(CardRequest(task, CardOrigin.None))
        rule.onNodeWithTag("checklist-add").performClick()
        rule.onNodeWithTag("checklist-add").performTextInput("Butt")
        rule.runOnIdle { ui.card = ui.card!!.moved(task.copy(id = "t9", listId = "other"), CardOrigin.None) }
        rule.waitForIdle()
        assertEquals("Butt", typedIn("checklist-add"))
        open(null)
        assertEquals(listOf("t9:Add(text=Butt)"), taps)
    }
}
