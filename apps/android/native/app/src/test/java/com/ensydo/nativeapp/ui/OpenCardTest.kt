package com.ensydo.nativeapp.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextReplacement
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The open card stays open, with what's typed in it, when the phone is turned: the screen is built again around it. */
class OpenCardTest : NotesComposeTest() {
    private val task = TaskRow("t1", "Write the report", done = false, listId = "list")
    private val kept = OpenCard()
    private val renamed = mutableListOf<String>()
    private var turns by mutableIntStateOf(0)
    private lateinit var ui: Chrome
    private lateinit var life: Life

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
                    KeepCardOpen(chrome, kept)
                    chrome.card?.let { req ->
                        key(req.nonce) {
                            TaskCardOverlay(
                                req = req, listName = "Inbox", inInbox = true, rowRect = { null }, onSave = {},
                                onRename = { t, title -> kept.renamed(t.id, title); renamed += title },
                                notesCore = FakeNotesCore(), onDone = { chrome.card = null }, onCheckOff = {}, onUncheck = {},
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

    private fun leave() = rule.runOnIdle { life.lifecycle.let { (it as LifecycleRegistry).currentState = Lifecycle.State.CREATED } }

    private fun turn() {
        leave()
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
        open(CardRequest(null, CardOrigin.None, section = "s1", note = true, listen = true, text = "Call Anna tomorrow"))
        turn()
        assertEquals("s1" to true, ui.card?.let { it.section to it.note })
        assertEquals(false, ui.card?.listen)
        // The example it began with doesn't come over what was typed since.
        assertEquals("", ui.card?.text)
        open(null)
        turn()
        assertNull(ui.card)
    }
}
