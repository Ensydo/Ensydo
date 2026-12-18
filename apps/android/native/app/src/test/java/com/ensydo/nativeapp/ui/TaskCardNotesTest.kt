package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.notes.NoteLinkContext
import com.ensydo.nativeapp.notes.NotesCore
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
    fun aNewTasksCardHasTheEditorToo() {
        // The same card as an open task's (Xy5okTUc): its notes start empty, whatever's given.
        show(null, "ignored")
        await { count("notes-row-0") > 0 }
        assertEquals(1, count("notes-editor"))
        assertEquals("", text("notes-row-0").removePrefix(SENTINEL.toString()))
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

    // A chip opens its task through the card's own close, so a title typed meanwhile is kept.
    // @feature:tasks.task-links
    @Test
    fun aTapOnAChipKeepsTheChangedTitleAndThenOpensTheTask() {
        val url = "https://app.ensydo.com/t/Tr1pPl4n"
        val chipCore = object : NotesCore {
            override fun open(markdown: String) = org.json.JSONObject()
                .put("doc", org.json.JSONObject())
                .put(
                    "rows",
                    org.json.JSONArray().put(
                        org.json.JSONObject()
                            .put("path", org.json.JSONArray(listOf(0))).put("kind", "paragraph").put("level", 0).put("depth", 0)
                            .put("quote", 0).put("marker", org.json.JSONObject().put("type", "none"))
                            .put("text", url).put("spans", org.json.JSONArray())
                            .put(
                                "links",
                                org.json.JSONArray().put(
                                    org.json.JSONObject().put("from", 0).put("to", url.length).put("href", url).put("url", url).put("task", "Tr1pPl4n").put("bare", true),
                                ),
                            ),
                    ),
                ).toString()
            override fun edit(doc: String, caret: String, edit: String) = error("no edit")
        }
        val renamed = mutableListOf<String>()
        val opened = mutableListOf<String>()
        rule.setContent {
            EnsydoTheme {
                TaskCardOverlay(
                    req = CardRequest(task, CardOrigin.None),
                    listName = "Inbox", inInbox = true, rowRect = { null }, onSave = {},
                    onRename = { _, t -> renamed += t },
                    body = url, notesCore = chipCore,
                    links = NoteLinkContext(mapOf("Tr1pPl4n" to LinkedTask("Tr1pPl4n", "task-1", "Plan the route", false))),
                    onOpenTask = { opened += it },
                    onDone = {}, onCheckOff = {}, onUncheck = {},
                )
            }
        }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("card-title").performTextInput("!")
        rule.onNodeWithTag("notes-row-0").performTouchInput { click(Offset(16f, centerY)) }
        // The chip's menu, then its Open.
        await { count("link-menu-open") > 0 }
        rule.onNodeWithTag("link-menu-open").performClick()
        await { rule.mainClock.advanceTimeBy(100); opened.isNotEmpty() }
        assertEquals(listOf("!Write the report"), renamed)
        assertEquals(listOf("task-1"), opened)
    }

    /** A link in the title is a piece: a tap on it shows its menu (not the caret), whose Open opens it (RichTitle.svelte). */
    // @feature:tasks.title
    @Test
    fun aTapOnALinkInTheTitleShowsItsMenuAndOpensIt() {
        val linked = TaskRow("t2", "[docs](https://x.org/) now", done = false, listId = "list")
        val titleCore = object : NotesCore by core {
            override fun titleLinks(title: String) =
                if (title.startsWith("[docs]")) """[{"from":0,"to":22,"text":"docs","url":"https://x.org/","bare":false}]""" else "[]"
        }
        val opened = mutableListOf<String>()
        rule.setContent {
            EnsydoTheme {
                TaskCardOverlay(
                    req = CardRequest(linked, CardOrigin.None),
                    listName = "Inbox", inInbox = true, rowRect = { null }, onSave = {},
                    onRename = { _, _ -> },
                    body = "", notesCore = titleCore,
                    links = NoteLinkContext(openUrl = { opened += it }),
                    onDone = {}, onCheckOff = {}, onUncheck = {},
                )
            }
        }
        await { count("card-title") > 0 }
        // Drawn as its words once the core has found it (the field's shown text; its input is the title).
        await { rule.mainClock.advanceTimeBy(50); text("card-title") == "docs now" }
        rule.onNodeWithTag("card-title").performTouchInput { click(Offset(6f, centerY)) }
        await { count("link-menu-open") > 0 }
        rule.onNodeWithTag("link-menu-open").performClick()
        await { rule.mainClock.advanceTimeBy(100); opened.isNotEmpty() }
        assertEquals(listOf("https://x.org/"), opened)
        assertEquals("[docs](https://x.org/) now", rule.onNodeWithTag("card-title").fetchSemanticsNode().config.getOrNull(androidx.compose.ui.semantics.SemanticsProperties.InputText)?.text)
    }
}
