package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composer
import androidx.compose.runtime.CompositionTracer
import androidx.compose.runtime.InternalComposeTracingApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.guide.Beat
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.guide.GuideDim
import com.ensydo.nativeapp.guide.GuideDraft
import com.ensydo.nativeapp.guide.GuideFacts
import com.ensydo.nativeapp.guide.GuideHost
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.UniffiNotesCore
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * What one typed key costs on a task's card: it composes the field it's typed in, not the card
 * around it, and one line of a description, not all of them. Counted with Compose's own tracer
 * (as `ListWorkTest`), so the app carries nothing for it; the numbers are in the message when one fails.
 */
@OptIn(InternalComposeTracingApi::class)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardTypingWorkTest : NotesComposeTest() {
    private val counts = java.util.TreeMap<String, Int>()
    private var on = false

    /** How often the core's answer to a letter of a note was drawn: counted while warming up too. */
    private var answers = 0

    private inner class Counter : CompositionTracer {
        override fun isTraceInProgress() = true
        override fun traceEventStart(key: Int, dirty1: Int, dirty2: Int, info: String) {
            if (!info.startsWith(APP)) return
            val name = info.substringAfter(APP).substringBefore(" (")
            if (name == "notes.NotesEditorContent") answers++
            if (on) counts.merge(name, 1, Int::plus)
        }
        override fun traceEventEnd() = Unit
    }

    @After
    fun off() {
        on = false
        Guide.clear()
    }

    /** The core's answers to a key: each composes too, so they're waited for. */
    private val reads = AtomicInteger()
    private val kinds = AtomicInteger()
    private val edits = AtomicInteger()
    private val saved = mutableListOf<String>()

    private val core = object : NotesCore by UniffiNotesCore("") {
        private val real = UniffiNotesCore("")
        override fun edit(doc: String, caret: String, edit: String): String = real.edit(doc, caret, edit).also { edits.incrementAndGet() }
    }

    /** What each of [keys] typed into [tag] composes, on average; the first ones, which warm up, not counted. */
    private fun type(tag: String, keys: String): Map<String, Double> {
        rule.onNodeWithTag(tag).performClick()
        rule.waitForIdle()
        keys.take(WARM).forEach { key(tag, it) }
        counts.clear()
        val asked = calls()
        on = true
        keys.drop(WARM).forEach { key(tag, it) }
        on = false
        val n = keys.length - WARM
        perKey = calls().zip(asked) { now, then -> (now - then).toDouble() / n }
        return counts.mapValues { it.value.toDouble() / n }
    }

    /** What the last [type] asked of the core for each key: marks in the title, the typed date's kind, edits of the note. */
    private var perKey = emptyList<Double>()

    private fun calls() = listOf(reads.get(), kinds.get(), edits.get())

    /** Only [allowed] composed, each at most so often a key. */
    private fun assertOnly(key: Map<String, Double>, vararg allowed: Pair<String, Double>) {
        val most = allowed.toMap()
        val over = key.filter { (name, n) -> n > (most[name] ?: 0.0) }
        assertTrue("composed too often a key: $over\nall: $key", over.isEmpty())
        assertTrue("nothing counted: is the tracer on?", key.isNotEmpty())
    }

    private fun key(tag: String, c: Char) {
        val before = Triple(reads.get(), kinds.get(), edits.get())
        val drawn = answers
        rule.onNodeWithTag(tag).performTextInput(c.toString())
        val note = tag.startsWith("notes")
        // The core counts an edit before its answer is back: a late one would count as the next letter's.
        await { (if (note) edits.get() > before.third && answers > drawn else tag != "new-task-input" || reads.get() > before.first && (Guide.state == null || kinds.get() > before.second)) }
        repeat(3) {
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
            rule.waitForIdle()
        }
    }

    private fun show(task: TaskRow?, body: String? = null, facts: CardFacts = CardFacts(), subtasks: List<TaskRow> = emptyList()) {
        Composer.setTracer(Counter())
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize()) {
                    TaskCardOverlay(
                        req = CardRequest(task, if (task == null) CardOrigin.Plus(Offset(360f, 800f)) else CardOrigin.None),
                        listName = "Inbox",
                        inInbox = true,
                        rowRect = { null },
                        onSave = {},
                        quickMarks = { _, _ -> reads.incrementAndGet(); emptyList() },
                        onAddAgain = { _, _, _, _ -> },
                        onRename = { _, title -> saved += title },
                        body = body,
                        onBody = { _, md, _ -> saved += md },
                        notesCore = core,
                        facts = facts,
                        onDone = {}, onCheckOff = {}, onUncheck = {},
                        onTags = {}, onAssignee = {}, onPriority = { _, _ -> }, onDraftPriority = {},
                        subtasks = subtasks,
                    )
                    GuideDim()
                    GuideHost(noScreens, ready = true, GuideFacts(card = "new"), barTop = 90.dp, kindOf = { kinds.incrementAndGet(); GuideDraft.Typed.Undated }, onShow = {}, onCloseBrowse = {})
                }
            }
        }
        rule.waitForIdle()
    }

    private val noScreens = object : ScreenSource {
        override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
        override fun read(key: String): String? = null
        override fun send(event: () -> JSONObject) {}
    }

    private val task = TaskRow("t1", "Call", done = false, listId = "list")

    private fun real() = assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)

    private fun note(rows: Int) = List(rows) { "- [ ] line number $it" }.joinToString("\n")

    // @feature:tasks.title
    @Test
    fun `a letter of a new task's title composes the field, not the card`() {
        real()
        show(null)
        await { count("notes-row-0") > 0 }
        val key = type("new-task-input", WORDS)
        assertOnly(key, *TITLE)
        assertEquals(listOf(1.0, 0.0, 0.0), perKey)
    }

    // @feature:onboarding.guide
    @Test
    fun `nor does it with the guide's bubble beside it`() {
        real()
        Guide.attach { true }
        Guide.answer(JSONObject().put("beat", Beat.Add.id))
        show(null)
        await { rule.mainClock.advanceTimeBy(100); count("guide") == 1 }
        await { count("notes-row-0") > 0 }
        val key = type("new-task-input", WORDS)
        assertOnly(key, *TITLE)
        assertEquals(listOf(1.0, 1.0, 0.0), perKey)
    }

    // @feature:tasks.title
    @Test
    fun `a letter of a task's title leaves its long note, subtasks and chips alone`() {
        real()
        show(task, note(40), CardFacts(priority = 2, tags = listOf("home")), List(12) { TaskRow("s$it", "Step $it", done = false, listId = "list") })
        await { count("notes-row-0") > 0 }
        val key = type("card-title", WORDS)
        assertOnly(key, *TITLE)
        assertEquals(listOf(0.0, 0.0, 0.0), perKey)
    }

    // @feature:tasks.description
    @Test
    fun `a letter of a long note composes its own line`() {
        real()
        show(task, note(40), CardFacts(priority = 2, tags = listOf("home")), List(12) { TaskRow("s$it", "Step $it", done = false, listId = "list") })
        await { count("notes-row-0") > 0 }
        val key = type("notes-row-3", WORDS)
        // (Each line is looked at once, `line`, but drawn only where it changed.)
        assertOnly(key, *NOTE, "notes.NotesEditorContent.line" to 41.0)
        assertEquals(listOf(0.0, 0.0, 1.0), perKey)
    }

    // @feature:tasks.description
    @Test
    fun `nor does a new task's first line of a note compose the card`() {
        real()
        show(null)
        await { count("notes-row-0") > 0 }
        val key = type("notes-row-0", WORDS)
        assertOnly(key, *NOTE, "notes.NotesEditorContent.line" to 1.0)
        assertEquals(listOf(0.0, 0.0, 1.0), perKey)
    }

    private companion object {
        const val APP = "com.ensydo.nativeapp."
        const val WARM = 4
        const val WORDS = "Call the plumber"

        /** The field typed in, and what hangs on its text. */
        val TITLE = arrayOf(
            "ui.TitleField" to 1.0, "ui.TitleField.<anonymous>.<anonymous>" to 1.0, "ui.caretInSight" to 1.0,
            "guide.guideAnchor" to 1.0, "guide.GuideDrafting" to 1.0,
            // (The bare field itself, with the box its text stands in.)
            "ui.TextInput" to 1.0, "ui.TextInput.<anonymous>" to 1.0, "ui.TextInput.<anonymous>.<anonymous>" to 1.0,
        )

        /** The line typed in, twice: the letter, then the core's answer to it. */
        val NOTE = arrayOf(
            // (Its lines' column, inside [LinesAsText]: with it, not again.)
            "notes.NotesEditorContent.<anonymous>" to 1.0,
            "notes.NotesEditor" to 1.0, "notes.NotesEditorContent" to 1.0, "notes.SaveNotes" to 1.0,
            "notes.NoteLine" to 1.0, "notes.Marker" to 1.0, "notes.quoteBars" to 1.0,
            "notes.NoteField" to 2.0, "notes.NoteField.<anonymous>.<anonymous>" to 2.0, "ui.caretInSight" to 2.0, "ui.lineOf" to 1.0,
        )
    }
}
