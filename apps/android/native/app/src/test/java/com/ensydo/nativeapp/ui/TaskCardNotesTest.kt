package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.notes.NoteLinkContext
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.CardChecklist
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
                onBody = { t, md, _ -> written += t.id to md },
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
                        body = "hello", onBody = { t, md, _ -> written += t.id to md }, notesCore = core,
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

    /** The card with a file under its notes. */
    @androidx.compose.runtime.Composable
    private fun CardWithFile(body: String?, coming: Boolean, core: NotesCore) = EnsydoTheme {
        TaskCardOverlay(
            req = CardRequest(task, CardOrigin.None),
            listName = "Inbox", inInbox = true, rowRect = { null }, onSave = {}, onRename = { _, _ -> },
            body = body, bodyComing = coming, notesCore = core,
            attachments = { androidx.compose.foundation.text.BasicText("paint.txt", it.testTag("a-file")) },
            onDone = {}, onCheckOff = {}, onUncheck = {},
        )
    }

    // The file showed under the title first and jumped down as the notes came (the first card after a start).
    // @feature:tasks.description
    @Test
    fun whatIsUnderTheNotesComesWithThem() {
        val opened = java.util.concurrent.CountDownLatch(1)
        val slow = object : NotesCore by core {
            override fun open(markdown: String): String {
                opened.await()
                return core.open(markdown)
            }
        }
        var body by mutableStateOf<String?>(null)
        rule.setContent { CardWithFile(body, coming = body == null, slow) }
        rule.waitForIdle()
        rule.onNodeWithTag("a-file").assertIsNotDisplayed()
        body = "hello"
        rule.waitForIdle()
        rule.onNodeWithTag("a-file").assertIsNotDisplayed()
        opened.countDown()
        await { count("notes-row-0") > 0 }
        rule.waitForIdle()
        rule.onNodeWithTag("a-file").assertIsDisplayed()
        val notes = rule.onNodeWithTag("notes-row-0").fetchSemanticsNode().boundsInRoot
        val file = rule.onNodeWithTag("a-file").fetchSemanticsNode().boundsInRoot
        assertTrue("the file ($file) is under the notes ($notes)", file.top >= notes.bottom)
    }

    // @feature:tasks.description
    @Test
    fun aCardWithoutNotesShowsWhatIsUnderThem() {
        rule.setContent { CardWithFile(null, coming = false, core) }
        rule.waitForIdle()
        rule.onNodeWithTag("a-file").assertIsDisplayed()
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
                    body = body, onBody = { t, md, _ -> written += t.id to md }, notesCore = core,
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

    private var stored by mutableStateOf<String?>("hello")

    private fun showStored() = rule.setContent {
        EnsydoTheme {
            TaskCardOverlay(
                req = CardRequest(task, CardOrigin.None),
                listName = "Inbox", inInbox = true, rowRect = { null }, onSave = {}, onRename = { _, _ -> },
                body = stored, onBody = { t, md, _ -> written += t.id to md }, notesCore = core,
                onDone = {}, onCheckOff = {}, onUncheck = {},
            )
        }
    }

    // Turned off, a checklist's lines go into the notes and are deleted: a keystroke the editor hasn't
    // answered yet travels with the toggle, and is never saved over the core's answer.
    // @feature:tasks.checklist-mode
    @Test
    fun aKeystrokeStillOnItsWayGoesWithTheChecklistsToggle() {
        val answer = java.util.concurrent.CountDownLatch(1)
        val slow = object : NotesCore by core {
            override fun edit(doc: String, caret: String, edit: String): String {
                answer.await()
                return core.edit(doc, caret, edit)
            }
        }
        val taps = mutableListOf<ChecklistTap>()
        var on by mutableStateOf(true)
        rule.setContent {
            EnsydoTheme {
                TaskCardOverlay(
                    req = CardRequest(task, CardOrigin.None),
                    listName = "Inbox", inInbox = true, rowRect = { null }, onSave = {}, onRename = { _, _ -> },
                    body = stored, onBody = { t, md, _ -> written += t.id to md }, notesCore = slow,
                    checklist = CardChecklist(on = on, allowed = true),
                    onChecklist = { _, tap -> taps += tap },
                    onDone = {}, onCheckOff = {}, onUncheck = {},
                )
            }
        }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTextInput("a")
        rule.onNodeWithTag("checklist-toggle").performClick()
        rule.waitForIdle()
        assertTrue("it waits for the keystroke: $taps", taps.isEmpty())
        answer.countDown()
        await { taps.isNotEmpty() }
        assertEquals(listOf<ChecklistTap>(ChecklistTap.Mode(on = false, body = "md1", was = "hello")), taps)
        on = false
        stored = "md1 with its lines"
        await { rule.mainClock.advanceTimeByFrame(); shows("md1 with its lines") }
        repeat(8) { rule.mainClock.advanceTimeBy(100); rule.waitForIdle(); Thread.sleep(10) }
        assertEquals(emptyList<Pair<String, String>>(), written)
    }

    private fun shows(words: String) = text("notes-row-0").removePrefix(SENTINEL.toString()) == words

    // Another device's change arrives between two keystrokes: the editor keeps what's being typed, and that's what is saved.
    // @feature:tasks.description
    @Test
    fun aChangeFromElsewhereDoesNotReplaceWhatIsBeingTyped() {
        showStored()
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTextInput("a")
        await { shows("edit1") }
        stored = "from the tablet"
        repeat(5) { rule.waitForIdle(); rule.mainClock.advanceTimeByFrame(); Thread.sleep(20) }
        assertTrue(shows("edit1"))
        // Typing goes on in the same document.
        rule.onNodeWithTag("notes-row-0").performTextInput("b")
        await { shows("edit2") }
        await { rule.mainClock.advanceTimeBy(100); written.lastOrNull() == "t1" to "md2" }
        // Left, it's still what was typed, though the core's answer to it isn't there yet.
        rule.onNodeWithTag("card-title").performClick()
        repeat(5) { rule.waitForIdle(); rule.mainClock.advanceTimeBy(100); Thread.sleep(20) }
        assertTrue(shows("edit2"))
    }

    // Only looked at with the caret in it, the note waits too, and shows the change once the caret has left.
    // @feature:tasks.description
    @Test
    fun aChangeFromElsewhereShowsOnceTheEditorIsLeft() {
        showStored()
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performClick()
        rule.waitForIdle()
        stored = "from the tablet"
        repeat(5) { rule.waitForIdle(); rule.mainClock.advanceTimeByFrame(); Thread.sleep(20) }
        assertTrue(shows("hello"))
        rule.onNodeWithTag("card-title").performClick()
        await { rule.mainClock.advanceTimeByFrame(); shows("from the tablet") }
        assertTrue(written.isEmpty())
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
        // (Typed at the title's end, where its cursor starts, as on the web.)
        assertEquals(listOf("Write the report!"), renamed)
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

    /** A new task's title with a link still has its quick add marks: tinted beside the link's words, and a tap keeps one as text. */
    // @feature:tasks.title
    // @feature:tasks.quick-add-keep-text
    @Test
    fun aNewTasksMarksShowAndTapBesideALink() {
        val titleCore = object : NotesCore by core {
            override fun titleLinks(title: String) =
                if (title.startsWith("[docs]")) """[{"from":0,"to":22,"text":"docs","url":"https://x.org/","bare":false}]""" else "[]"
        }
        val keptWords = mutableListOf<List<String>>()
        rule.setContent {
            EnsydoTheme {
                TaskCardOverlay(
                    req = CardRequest(null, CardOrigin.None),
                    listName = "Inbox", inInbox = true, rowRect = { null }, onSave = {},
                    quickMarks = { t, kept ->
                        keptWords += kept
                        val at = t.indexOf("friday")
                        if (at < 0 || "friday" in kept) emptyList() else listOf(QuickMark(at, at + 6, deadline = false))
                    },
                    onSaveNew = { _, _, _ -> true },
                    onRename = { _, _ -> },
                    body = "", notesCore = titleCore,
                    onDone = {}, onCheckOff = {}, onUncheck = {},
                )
            }
        }
        await { count("new-task-input") > 0 }
        // A break in what's pasted is one space, with the space around it.
        rule.onNodeWithTag("new-task-input").performTextInput("[docs](https://x.org/) \r\n friday")
        await { rule.mainClock.advanceTimeBy(50); text("new-task-input") == "docs friday" }
        fun layout() = mutableListOf<androidx.compose.ui.text.TextLayoutResult>().also {
            rule.onNodeWithTag("new-task-input").fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult].action!!.invoke(it)
        }.first()
        fun tinted() = layout().layoutInput.text.spanStyles.filter { it.item.background != androidx.compose.ui.graphics.Color.Unspecified }.map { it.start to it.end }
        await { rule.mainClock.advanceTimeBy(50); tinted() == listOf(5 to 11) }
        val box = layout().getBoundingBox(7)
        rule.onNodeWithTag("new-task-input").performTouchInput { click(box.center) }
        await { rule.mainClock.advanceTimeBy(50); keptWords.last() == listOf("friday") }
        await { rule.mainClock.advanceTimeBy(50); tinted().isEmpty() }
    }

    /** Asked to close from outside (the Undo card's Show): the title typed is saved first. */
    // @feature:tasks.undo
    @Test
    fun shutFromOutsideTheCardSavesItsTitleAndCloses() {
        val renamed = mutableListOf<String>()
        var done = false
        val shut = androidx.compose.runtime.mutableStateOf(false)
        rule.setContent {
            EnsydoTheme {
                TaskCardOverlay(
                    req = CardRequest(TaskRow("t3", "Write", done = false, listId = "list"), CardOrigin.None),
                    listName = "Inbox", inInbox = true, rowRect = { null }, onSave = {},
                    shut = shut.value,
                    onRename = { _, t -> renamed += t },
                    body = "", notesCore = core,
                    onDone = { done = true }, onCheckOff = {}, onUncheck = {},
                )
            }
        }
        await { count("card-title") > 0 }
        rule.onNodeWithTag("card-title").performTextInput("!")
        assertEquals(emptyList<String>(), renamed)
        shut.value = true
        await { rule.mainClock.advanceTimeBy(100); done }
        assertEquals(listOf("Write!"), renamed)
    }

    /** A break pasted is one space; before other words nothing gets shorter, so the cursor stays after it. */
    // @feature:tasks.title
    @Test
    fun aPastedBreakIsASpace() {
        assertEquals("Buy milk and eggs", oneLine("Buy ", "Buy milk \r\n and\neggs"))
        assertEquals("a   b tail", oneLine("tail", "a \r\nb tail"))
        assertEquals("as  typed", oneLine("as ", "as  typed"))
    }
}
