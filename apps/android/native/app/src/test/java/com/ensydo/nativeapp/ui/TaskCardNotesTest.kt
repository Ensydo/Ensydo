package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.SENTINEL
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The notes on the task card: the editor shows the task's body and what's typed in it is written (the core is a fake). */
@OptIn(ExperimentalTestApi::class)
class TaskCardNotesTest : NotesComposeTest() {
    private val task = TaskRow("t1", "Write the report", done = false, listId = "list")
    private val written = mutableListOf<Pair<String, String>>()
    private val core = FakeNotesCore()

    private fun text(tag: String) =
        rule.onNodeWithTag(tag).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.EditableText].text

    private fun show(task: TaskRow?, body: String?) = rule.setContent {
        EnsydoTheme {
            TaskCardOverlay(
                req = CardRequest(task, CardOrigin.None),
                listName = "Inbox",
                inInbox = true,
                rowRect = { null },
                onSave = {},
                onRename = { _, _ -> },
                body = body,
                onBody = { t, md -> written += t.id to md },
                notesCore = core,
                onDone = {},
                onCheckOff = {},
                onUncheck = {},
            )
        }
    }

    // @feature:tasks.description
    @Test
    fun anExistingTasksCardShowsItsNotes() {
        show(task, "hello")
        await { count("notes-row-0") > 0 }
        assertEquals(1, count("notes-editor"))
        assertEquals("hello", text("notes-row-0").removePrefix(SENTINEL.toString()))
        assertEquals(1, count("card-title"))
    }

    // @feature:tasks.description
    @Test
    fun typingInTheNotesWritesTheNewMarkdownOnce() {
        show(task, "hello")
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        // The write waits for typing to pause (the test's clock, moved on by hand).
        await { rule.mainClock.advanceTimeBy(100); written.isNotEmpty() }
        assertEquals(listOf("t1" to "md1"), written)
    }

    // @feature:tasks.description
    @Test
    fun theLastChangeIsWrittenWhenTheCardGoesAway() {
        var open by mutableStateOf(true)
        rule.setContent {
            EnsydoTheme {
                if (open) {
                    TaskCardOverlay(
                        req = CardRequest(task, CardOrigin.None),
                        listName = "Inbox", inInbox = true, rowRect = { null }, onSave = {}, onRename = { _, _ -> },
                        body = "hello", onBody = { t, md -> written += t.id to md }, notesCore = core,
                        onDone = {}, onCheckOff = {}, onUncheck = {},
                    )
                }
            }
        }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        // The core's answer is on screen (and heard, in the same step) before the card goes.
        await { core.calls.isNotEmpty() && text("notes-row-0").contains("edit1") }
        assertTrue(written.isEmpty())
        open = false
        rule.waitForIdle()
        assertEquals(listOf("t1" to "md1"), written)
    }

    // @feature:tasks.description
    @Test
    fun aNewTasksCardHasNoEditor() {
        show(null, "ignored")
        await { count("new-task-input") > 0 }
        assertEquals(0, count("notes-editor"))
    }

    // A saved Markdown echoes back from the core's task screen late, after more typing than the editor remembers.
    // @feature:tasks.description
    @Test
    fun aLateEchoOfAnEarlierSaveKeepsWhatWasTypedSince() {
        var body by mutableStateOf<String?>("hello")
        rule.setContent {
            EnsydoTheme {
                TaskCardOverlay(
                    req = CardRequest(task, CardOrigin.None),
                    listName = "Inbox", inInbox = true, rowRect = { null }, onSave = {}, onRename = { _, _ -> },
                    body = body, onBody = { t, md -> written += t.id to md }, notesCore = core,
                    onDone = {}, onCheckOff = {}, onUncheck = {},
                )
            }
        }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTextInput("a")
        await { rule.mainClock.advanceTimeBy(100); written.contains("t1" to "md1") }
        // More changes than the editor remembers having reported.
        for (n in 2..20) {
            rule.onNodeWithTag("notes-row-0").performTextInput("a")
            await { core.calls.size >= n }
        }
        body = "md1"
        rule.waitForIdle()
        await { rule.mainClock.advanceTimeBy(100); written.last() == "t1" to "md20" }
        assertTrue(text("notes-row-0").contains("edit20"))
    }
}
