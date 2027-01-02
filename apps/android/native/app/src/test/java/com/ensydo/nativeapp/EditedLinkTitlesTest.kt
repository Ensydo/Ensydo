package com.ensydo.nativeapp

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import com.ensydo.nativeapp.EditedLinkTitles.WrittenLine
import com.ensydo.nativeapp.notes.NotesDraft
import com.ensydo.nativeapp.ui.ChecklistTap
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import uniffi.ensydo_core_uniffi.linksToTitle
import uniffi.ensydo_core_uniffi.markdownParse
import uniffi.ensydo_core_uniffi.markdownSerialize

/** Links typed or pasted into a task that's already there: read once the writing pauses, new ones only. */
@OptIn(ExperimentalCoroutinesApi::class)
class EditedLinkTitlesTest {
    private val read = mutableListOf<List<String>>()
    private val sent = mutableListOf<Pair<String, Map<String, String>>>()

    // The core's linksToTitle, stood in for: bare https links.
    private val links = { text: String -> Regex("https://\\S+").findAll(text).map { it.value }.filter { !text.contains("](${it}") }.toList() }

    private fun kotlinx.coroutines.test.TestScope.titles() = EditedLinkTitles(
        this,
        links = { links(it) },
        read = { urls -> read += urls; urls.associateWith { "Title of $it" } },
        send = { id, t, _ -> sent += id to t },
    )

    // @feature:tasks.link-titles
    @Test
    fun aLinkPastedIntoTheNotesGetsItsTitleOnceTheWritingPauses() = runTest {
        val t = titles()
        t.edited("t1", "body", "Read https://example.com/docs", was = "Read")
        advanceTimeBy(EditedLinkTitles.PAUSE_MS - 100)
        assertEquals(emptyList<Any>(), sent)
        advanceUntilIdle()
        assertEquals(listOf("t1" to mapOf("https://example.com/docs" to "Title of https://example.com/docs")), sent)
    }

    private fun kotlinx.coroutines.test.TestScope.lineTitles(sent: MutableList<Pair<String, WrittenLine?>>) =
        EditedLinkTitles(this, links = { links(it) }, read = { urls -> urls.associateWith { "Title" } }, send = { id, _, line -> sent += id to line })

    // A checklist's line is sent alone, as it says by then; the title and notes say none.
    // @feature:tasks.link-titles
    @Test
    fun aLinkInAChecklistLineIsSentWithTheLine() = runTest {
        val lines = mutableListOf<Pair<String, WrittenLine?>>()
        val t = lineTitles(lines)
        t.tapped("t1", ChecklistTap.Edit("c1", "See https://a.org", was = "See"))
        // Typed on in the same go: new against what the line said before it.
        t.tapped("t1", ChecklistTap.Edit("c1", "See https://a.org soon", was = "See"))
        t.tapped("t1", ChecklistTap.Add("https://b.org"))
        t.tapped("t1", ChecklistTap.AddBelow("c1", "n1", "https://c.org"))
        t.tapped("t1", ChecklistTap.Tick("c1", true))
        t.tapped("t2", ChecklistTap.Edit("c1", "Old https://a.org again", was = "Old https://a.org"))
        t.edited("t3", "title", "See https://a.org", was = "See")
        advanceUntilIdle()
        assertEquals(setOf("t1" to WrittenLine("c1", "See https://a.org soon"), "t1" to WrittenLine(null, "https://b.org"), "t1" to WrittenLine("n1", "https://c.org"), "t3" to null), lines.toSet())
    }

    // @feature:tasks.link-titles
    @Test
    fun aNewLineEditedBeforeItsTitleCameStillGetsIt() = runTest {
        val lines = mutableListOf<Pair<String, WrittenLine?>>()
        val t = lineTitles(lines)
        t.tapped("t1", ChecklistTap.Add("https://a.org"))
        advanceTimeBy(500)
        t.tapped("t1", ChecklistTap.Edit("c1", "https://a.org tomorrow", was = "https://a.org"))
        advanceUntilIdle()
        assertEquals("t1" to WrittenLine("c1", "https://a.org tomorrow"), lines.last())
        lines.clear()
        // Made bare again by hand, it stays so.
        t.tapped("t1", ChecklistTap.Edit("c1", "https://a.org", was = "[Title](https://a.org)"))
        advanceUntilIdle()
        t.tapped("t1", ChecklistTap.Edit("c1", "https://a.org today", was = "https://a.org"))
        advanceUntilIdle()
        assertEquals(emptyList<Any>(), lines)
    }

    // @feature:tasks.link-titles
    @Test
    fun aLinkStillBeingTypedIsReadOnlyAsItEnds() = runTest {
        val t = titles()
        // Saved at each pause in the typing; the stored notes follow.
        t.edited("t1", "body", "See https://exa", was = "See")
        advanceTimeBy(500)
        t.edited("t1", "body", "See https://example.com", was = "See https://exa")
        advanceTimeBy(500)
        t.edited("t1", "body", "See https://example.com/a", was = "See https://example.com")
        advanceUntilIdle()
        assertEquals(listOf(listOf("https://example.com/a")), read)
    }

    // @feature:tasks.link-titles
    @Test
    fun linksThatWereThereBeforeAreNotRead() = runTest {
        val t = titles()
        t.edited("t1", "body", "Old https://old.org and more", was = "Old https://old.org")
        t.edited("t2", "body", "Not known https://b.org", was = null)
        t.edited("t3", "title", "Call about https://c.org", was = "Call about")
        advanceUntilIdle()
        assertEquals(listOf(listOf("https://c.org")), read)
        assertEquals(listOf("t3"), sent.map { it.first })
    }

    // @feature:tasks.link-titles
    @Test
    fun aLinkDeletedBeforeThePauseIsNotRead() = runTest {
        val t = titles()
        t.edited("t1", "body", "Oops https://private.example", was = "Oops")
        advanceTimeBy(500)
        t.edited("t1", "body", "Oops", was = "Oops https://private.example")
        advanceUntilIdle()
        assertEquals(emptyList<Any>(), read)
    }

    // @feature:tasks.link-titles
    @Test
    fun aLinkSomeoneElseChangedWhileIWriteIsntMine() = runTest {
        val t = titles()
        val draft = NotesDraft()
        // The notes hold someone else's link; I start writing in them.
        draft.take("Plan https://theirs.example")
        draft.writing = true
        draft.typed("Plan https://theirs.example and mine")
        draft.flush()?.let { t.edited("t1", "body", it, draft.from) }
        // They remove it meanwhile: the change waits while I write, my editor still has it.
        draft.take("Plan")
        draft.typed("Plan https://theirs.example and mine https://mine.example")
        draft.flush()?.let { t.edited("t1", "body", it, draft.from) }
        advanceUntilIdle()
        assertEquals(listOf(listOf("https://mine.example")), read)
    }

    // @feature:tasks.link-titles
    @Test
    fun aLinkInTheOldTextInAnyFormIsntNew() = runTest {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)
        val core = { md: String -> linksToTitle(md, "https://app.ensydo.com") }
        val rewrite = { md: String -> runCatching { markdownSerialize(markdownParse(md)) }.getOrNull() }
        val t = EditedLinkTitles(this, links = { core(it) }, read = { urls -> read += urls; urls.associateWith { "T" } }, send = { id, m, _ -> sent += id to m }, rewrite = { rewrite(it) })
        for (old in listOf("see https://ev&#105;l.example/x now", "see [https://evil.example/x](https://ev&#0105;l.example/x) now", "see https\\://evil.example/x now")) {
            // A word typed in the paragraph: the editor writes it again.
            val typed = "I " + rewrite(old)!!
            t.edited("t1", "body", typed, was = old)
            advanceUntilIdle()
            assertEquals(old, emptyList<Any>(), read)
            t.edited("t1", "body", "$typed https://mine.example", was = typed)
            advanceUntilIdle()
            assertEquals(old, listOf(listOf("https://mine.example")), read)
            read.clear()
        }
        assertTrue(EditedLinkTitles.mentioned("https://a.example/x", "[A](https://A.example/x)"))
        assertFalse(EditedLinkTitles.mentioned("https://a.example/x", "see https://a.example/y"))
    }

    // @feature:tasks.link-titles
    @Test
    fun nothingIsSentWhenNoTitleWasFound() = runTest {
        val t = EditedLinkTitles(this, links = { links(it) }, read = { emptyMap() }, send = { id, m, _ -> sent += id to m })
        t.edited("t1", "body", "https://offline.org", was = "")
        advanceUntilIdle()
        assertEquals(emptyList<Any>(), sent)
    }
}
