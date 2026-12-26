package com.ensydo.nativeapp.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.IntSize
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

/** The open card stays open, with what's typed in it, when the phone is turned: the screen is built again around it. */
class OpenCardTest : NotesComposeTest() {
    private val task = TaskRow("t1", "Write the report", done = false, listId = "list")
    private val kept = OpenCard()
    private val renamed = mutableListOf<String>()
    private var turns by mutableIntStateOf(0)
    private var facts by mutableStateOf(CardFacts())
    private var window by mutableStateOf(upright)
    private lateinit var ui: Chrome
    private lateinit var life: Life

    private companion object {
        val upright = IntSize(1080, 2400)
    }

    private class Life : LifecycleOwner {
        override val lifecycle = LifecycleRegistry.createUnsafe(this).apply { currentState = Lifecycle.State.RESUMED }
    }

    /** App.kt's part of it: each turn has a [Chrome] and a lifecycle of its own, the view model stays. */
    private fun show() = rule.setContent {
        EnsydoTheme {
            key(turns) {
                val chrome = remember { Chrome() }.also { ui = it }
                val owner = remember { Life() }.also { life = it }
                CompositionLocalProvider(LocalLifecycleOwner provides owner) {
                    KeepCardOpen(chrome, kept, window)
                    chrome.card?.let { req ->
                        key(req.nonce) {
                            TaskCardOverlay(
                                req = req, listName = "Inbox", inInbox = true, rowRect = { null }, onSave = {},
                                onRename = { t, title -> kept.renamed(t.id, title); renamed += title },
                                notesCore = FakeNotesCore(), facts = facts, onDone = { chrome.card = null }, onCheckOff = {}, onUncheck = {},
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
}
