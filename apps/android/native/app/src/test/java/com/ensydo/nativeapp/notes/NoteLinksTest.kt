package com.ensydo.nativeapp.notes

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.click
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextRange
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

private fun link(from: Int, to: Int, url: String?, task: String? = null, bare: Boolean = false) =
    NoteLink(from, to, url.orEmpty(), url, task, bare)

private val tasks = mapOf(
    "Tr1pPl4n" to LinkedTask("Tr1pPl4n", "task-1", "Plan the route", done = false),
    "D0neT4sk" to LinkedTask("D0neT4sk", "task-2", "Book the hotel", done = true),
)

/** How links are read, drawn and mapped (the core classifies them: its rows say which are tasks). */
@RunWith(RobolectricTestRunner::class)
class NoteLinkParseTest {
    @Test
    fun theRowsLinksAreReadWithTheirTaskAndWhetherTheyOpen() {
        val json = JSONObject()
            .put("doc", JSONObject())
            .put(
                "rows",
                JSONArray().put(
                    JSONObject()
                        .put("path", JSONArray(listOf(0))).put("kind", "paragraph").put("level", 0).put("depth", 0).put("quote", 0)
                        .put("marker", JSONObject().put("type", "none")).put("text", "abc").put("spans", JSONArray())
                        .put(
                            "links",
                            JSONArray()
                                .put(JSONObject().put("from", 0).put("to", 3).put("href", "x").put("url", JSONObject.NULL).put("task", JSONObject.NULL).put("bare", false))
                                .put(JSONObject().put("from", 0).put("to", 3).put("href", "h").put("url", "https://a.b/t/c").put("task", "c").put("bare", true)),
                        ),
                ),
            )
        val links = NotesModel.parseOpen(json.toString(), "").rows.single().links
        assertEquals(link(0, 3, null).copy(href = "x"), links[0])
        assertEquals(NoteLink(0, 3, "h", "https://a.b/t/c", "c", true), links[1])
    }

    @Test
    fun aRowWithoutLinksHasNone() {
        val row = JSONObject()
            .put("path", JSONArray(listOf(0))).put("kind", "paragraph").put("level", 0).put("depth", 0).put("quote", 0)
            .put("marker", JSONObject().put("type", "none")).put("text", "").put("spans", JSONArray())
        val model = NotesModel.parseOpen(JSONObject().put("doc", JSONObject()).put("rows", JSONArray().put(row)).toString(), "")
        assertEquals(emptyList<NoteLink>(), model.rows.single().links)
    }

    @Test
    fun aTapOpensTheTaskThisDeviceHasNothingForOneItDoesNotAndTheAddressOfAnyOtherLink() {
        val opened = mutableListOf<String>()
        val ctx = NoteLinkContext(tasks, openTask = { opened += "task:$it" }, openUrl = { opened += "url:$it" })
        ctx.open(link(0, 1, "https://a.b/t/Tr1pPl4n", "Tr1pPl4n"))
        // A task this device doesn't have: nothing (never the browser; the web says it isn't shared).
        ctx.open(link(0, 1, "https://a.b/t/Unkn0wn1", "Unkn0wn1"))
        ctx.open(link(0, 1, "https://example.com/"))
        // An address the app doesn't open: nothing.
        ctx.open(link(0, 1, null))
        assertEquals(listOf("task:task-1", "url:https://example.com/"), opened)
    }

    // The server's own links are the app's to open: a list, and a task this device doesn't have (the app says so).
    // @feature:tasks.task-links
    @Test
    fun aLinkToAListOrATaskOnTheServerOpensInTheApp() {
        val opened = mutableListOf<String>()
        val ctx = NoteLinkContext(tasks, openTask = { opened += "task:$it" }, openUrl = { opened += "url:$it" }, openApp = { opened += "app:$it" })
        ctx.open(link(0, 1, "https://a.b/l/L1st0000").copy(app = true))
        ctx.open(link(0, 1, "https://a.b/t/Unkn0wn1", "Unkn0wn1").copy(app = true))
        ctx.open(link(0, 1, "https://a.b/t/Tr1pPl4n", "Tr1pPl4n").copy(app = true))
        assertEquals(listOf("app:https://a.b/l/L1st0000", "app:https://a.b/t/Unkn0wn1", "task:task-1"), opened)
    }

    // A link to one of a task's comments opens the task and asks its card for the comment.
    // @feature:comments.links
    @Test
    fun aLinkToACommentOpensItsTaskAtTheComment() {
        val opened = mutableListOf<String>()
        val ctx = NoteLinkContext(tasks, openTask = { opened += "task:$it" }, aimAt = { t, c -> opened += "aim:$t:$c" })
        ctx.open(link(0, 1, "https://a.b/t/Tr1pPl4n#c-C0mment1", "Tr1pPl4n").copy(app = true, comment = "C0mment1"))
        // Its card's links (opened through the card's own) still ask for it.
        ctx.withOpen({ opened += "card:$it" }, {}).open(link(0, 1, "https://a.b/t/D0neT4sk#c-C2", "D0neT4sk").copy(comment = "C2"))
        assertEquals(listOf("aim:task-1:C0mment1", "task:task-1", "aim:task-2:C2", "card:task-2"), opened)
        // A plain link to a task lets go of the comment asked for before.
        opened.clear()
        ctx.open(link(0, 1, "https://a.b/t/Tr1pPl4n", "Tr1pPl4n").copy(app = true))
        assertEquals(listOf("aim:task-1:null", "task:task-1"), opened)
        // Read from the core's row.
        val json = JSONObject().put("doc", JSONObject()).put(
            "rows",
            JSONArray().put(
                JSONObject()
                    .put("path", JSONArray(listOf(0))).put("kind", "paragraph").put("level", 0).put("depth", 0).put("quote", 0)
                    .put("marker", JSONObject().put("type", "none")).put("text", "abc").put("spans", JSONArray())
                    .put("links", JSONArray().put(JSONObject().put("from", 0).put("to", 3).put("href", "h").put("url", "https://a.b/t/c#c-Cc").put("task", "c").put("bare", true).put("app", true).put("comment", "Cc"))),
            ),
        )
        assertEquals("Cc", NotesModel.parseOpen(json.toString(), "").rows.single().links.single().comment)
    }

    @Test
    fun aChipSaysTheTitleOrTheCodeOrUntitled() {
        val ctx = NoteLinkContext(tasks + ("Blank123" to LinkedTask("Blank123", "t3", "", false)), untitled = "Untitled")
        assertTrue(chipLabel(link(0, 1, "u", "Tr1pPl4n"), ctx).contains("Plan the route"))
        assertTrue(chipLabel(link(0, 1, "u", "Blank123"), ctx).contains("Untitled"))
        assertTrue(chipLabel(link(0, 1, "u", "Unkn0wn1"), ctx).contains("Unkn0wn1"))
        // Ticked when done.
        assertTrue(chipLabel(link(0, 1, "u", "D0neT4sk"), ctx).contains("☑"))
        assertFalse(chipLabel(link(0, 1, "u", "Tr1pPl4n"), ctx).contains("☑"))
    }
}

/** The field's text with chips in it: what it shows, where the caret can go, and when the address comes back. */
class ChipTransformationTest {
    private val c = EnsydoColors(false)
    private val ctx = NoteLinkContext(tasks)
    private val text = "go https://x.y/t/Tr1pPl4n now"
    private val links = listOf(link(3, 3 + "https://x.y/t/Tr1pPl4n".length, "https://x.y/t/Tr1pPl4n", "Tr1pPl4n", bare = true))

    private fun shown(selection: TextRange?, links: List<NoteLink> = this.links) =
        ChipTransformation(links, ctx, c, selection).let { it to it.filter(AnnotatedString(text)) }

    @Test
    fun aPastedLinkShowsTheTitleInPlaceOfItsAddress() {
        val (_, out) = shown(null)
        val label = chipLabel(links[0], ctx)
        assertEquals("go $label now", out.text.text)
    }

    @Test
    fun theCaretNeverLandsInsideAChip() {
        val (_, out) = shown(null)
        val label = chipLabel(links[0], ctx)
        val to = links[0].to
        val map = out.offsetMapping
        assertEquals(3, map.originalToTransformed(3))
        assertEquals(3 + label.length, map.originalToTransformed(to))
        assertEquals(3 + label.length + 4, map.originalToTransformed(text.length))
        // Inside it: its start or its end, whichever is nearer.
        assertEquals(3, map.originalToTransformed(5))
        assertEquals(3 + label.length, map.originalToTransformed(to - 2))
        for (i in 4 until 3 + label.length) {
            val back = map.transformedToOriginal(i)
            assertTrue("$i -> $back", back == 3 || back == to)
        }
        assertEquals(text.length, map.transformedToOriginal(out.text.length))
        assertEquals(0, map.transformedToOriginal(0))
    }

    @Test
    fun aSelectionTouchingTheLinkShowsItsAddressToEditIt() {
        for (sel in listOf(TextRange(3), TextRange(links[0].to), TextRange(10), TextRange(0, 20))) {
            assertEquals("$sel", text, shown(sel).second.text.text)
        }
        // Beside it, not touching: still a chip.
        assertTrue(shown(TextRange(1)).second.text.text.length < text.length)
        assertTrue(shown(TextRange(links[0].to + 1)).second.text.text.length < text.length)
    }

    @Test
    fun onlyAPastedLinkToATaskIsReplaced() {
        for (l in listOf(links[0].copy(bare = false), links[0].copy(task = null), link(3, 9, "https://x.y"))) {
            assertEquals(text, shown(null, listOf(l)).second.text.text)
        }
        // A link longer than the text (a stale row) is left alone.
        assertEquals(text, shown(null, listOf(links[0].copy(to = 99))).second.text.text)
    }

    @Test
    fun twoChipsAndTheTextAroundThemKeepTheirOffsets() {
        val two = "[$text]"
        val ls = listOf(link(1, 3, "https://x.y/t/D0neT4sk", "D0neT4sk", true), link(5, 10, "https://x.y/t/Tr1pPl4n", "Tr1pPl4n", true))
        val tf = ChipTransformation(ls, ctx, c, null)
        val out = tf.filter(AnnotatedString(two))
        val a = chipLabel(ls[0], ctx).length
        val b = chipLabel(ls[1], ctx).length
        assertEquals(two.length - 2 - 5 + a + b, out.text.length)
        assertEquals(1 + a + 2, out.offsetMapping.originalToTransformed(5))
        assertEquals(5, out.offsetMapping.transformedToOriginal(1 + a + 2))
        assertEquals(1, tf.originalChar(2))
        assertEquals(5, tf.originalChar(1 + a + 2 + 1))
        assertEquals(10 + 0, out.offsetMapping.transformedToOriginal(1 + a + 2 + b))
    }
}

/** Links in the editor: what a tap on a link or a chip does, and what a chip shows. */
@OptIn(ExperimentalTestApi::class)
class NoteLinksComposeTest : NotesComposeTest() {
    private val url = "https://app.ensydo.com/t/Tr1pPl4n"
    private val row = { index: Int, text: String, links: List<NoteLink> ->
        NoteRow(listOf(index), RowKind.Paragraph, 0, 0, NoteMarker.None, 0, null, text, links.map { NoteSpan(it.from, it.to, listOf(NoteMark.Link(it.href))) }, links)
    }

    private val edits = mutableListOf<EditOp>()

    private fun show(model: NotesModel, ctx: NoteLinkContext) {
        rule.setContent { EnsydoTheme { NotesEditorContent(model, { true }, { _, op, _ -> edits += op }, links = ctx) } }
        rule.waitForIdle()
    }

    private fun tapAt(x: Float) {
        rule.onNodeWithTag("notes-row-0").performTouchInput { click(Offset(x, centerY)) }
        rule.waitForIdle()
    }

    private fun menu(item: String) {
        rule.onNodeWithTag("link-menu-$item").performClick()
        rule.waitForIdle()
    }

    private fun text(tag: String) =
        rule.onNodeWithTag(tag).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.EditableText].text

    private fun model(vararg rows: NoteRow) = NotesModel(rows.toList(), null, "{}", "", 0)

    // @feature:tasks.task-links
    @Test
    fun aPastedLinkToATaskIsAChipThatOpensTheTask() {
        val opened = mutableListOf<String>()
        val l = link(0, url.length, url, "Tr1pPl4n", bare = true)
        show(model(row(0, url, listOf(l))), NoteLinkContext(tasks, openTask = { opened += it }, openUrl = { opened += "url:$it" }))
        assertTrue(text("notes-row-0").contains("Plan the route"))
        assertFalse(text("notes-row-0").contains("app.ensydo.com"))
        tapAt(16f)
        // Not the text's tap: no caret, no keyboard; its menu.
        rule.onNodeWithTag("notes-row-0").assertIsNotFocused()
        assertEquals(emptyList<String>(), opened)
        menu("open")
        assertEquals(listOf("task-1"), opened)
        assertEquals(0, count("link-menu"))
    }

    // @feature:tasks.task-links
    @Test
    fun theCaretInAChipShowsItsAddressToEditItAndAwayFromItTheTitleAgain() {
        val l = link(0, url.length, url, "Tr1pPl4n", bare = true)
        show(model(row(0, "$url and more", listOf(l)), row(1, "other", emptyList())), NoteLinkContext(tasks))
        assertTrue(text("notes-row-0").contains("Plan the route"))
        // The caret goes into the link: its address, as typed.
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(1 + 4))
        rule.waitForIdle()
        assertTrue(text("notes-row-0").contains("app.ensydo.com"))
        assertFalse(text("notes-row-0").contains("Plan the route"))
        // After the text that follows it, the chip is back.
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(1 + url.length + 5))
        rule.waitForIdle()
        assertTrue(text("notes-row-0").contains("Plan the route"))
    }

    // @feature:tasks.task-links
    @Test
    fun aTaskThisDeviceDoesNotHaveShowsItsCode() {
        val l = link(0, url.length, url, "Tr1pPl4n", bare = true)
        show(model(row(0, url, listOf(l))), NoteLinkContext())
        assertTrue(text("notes-row-0").contains("Tr1pPl4n"))
        assertFalse(text("notes-row-0").contains("app.ensydo.com"))
    }

    // @feature:tasks.description
    @Test
    fun aTapOnALinkShowsItsMenuWhoseOpenOpensItAndAnywhereElseIsTheFields() {
        val opened = mutableListOf<String>()
        val text = "https://example.com/ and more words here"
        val l = link(0, "https://example.com/".length, "https://example.com/")
        show(model(row(0, text, listOf(l))), NoteLinkContext(openUrl = { opened += it }))
        tapAt(16f)
        assertEquals(1, count("link-menu"))
        menu("open")
        assertEquals(listOf("https://example.com/"), opened)
        // The last words are no link: the field takes the tap (and the caret), no menu.
        rule.onNodeWithTag("notes-row-0").performTouchInput { click(Offset(width - 12f, centerY)) }
        rule.waitForIdle()
        assertEquals(0, count("link-menu"))
        assertEquals(1, opened.size)
    }

    // The web's LinkMenu on a touch screen (8soyYMrN): Edit changes the link's text and address, Remove takes the link away.
    // @feature:tasks.task-links
    @Test
    fun theLinkMenuEditsAndRemovesTheLinkThroughTheCore() {
        val l = link(0, 12, "https://example.com/docs")
        show(model(row(0, "the docs now and more", listOf(l))), NoteLinkContext())
        tapAt(16f)
        menu("edit")
        rule.onNodeWithTag("link-menu-text").performTextReplacement("the guide")
        rule.onNodeWithTag("link-menu-url").performTextReplacement("https://example.org/guide")
        menu("save")
        assertEquals(listOf<EditOp>(EditOp.SetLink(0, 12, "the guide", "https://example.org/guide")), edits)
        assertEquals(0, count("link-menu"))
        tapAt(16f)
        menu("remove")
        assertEquals(EditOp.Unlink(0, 12), edits.last())
    }

    // @feature:tasks.task-links
    @Test
    fun copyPutsTheAddressOnTheClipboardAndSaysSo() {
        val l = link(0, "https://example.com/".length, "https://example.com/")
        show(model(row(0, "https://example.com/ and more", listOf(l))), NoteLinkContext())
        tapAt(16f)
        menu("copy")
        val clip = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
            .getSystemService(android.content.ClipboardManager::class.java).primaryClip
        assertEquals("https://example.com/", clip?.getItemAt(0)?.text?.toString())
        // The menu stays, saying so.
        assertEquals(1, count("link-menu"))
    }

    // @feature:tasks.description
    @Test
    fun anAddressTheAppDoesNotOpenIsOnlyText() {
        val opened = mutableListOf<String>()
        show(model(row(0, "javascript:1", listOf(link(0, 12, null)))), NoteLinkContext(openUrl = { opened += it }, openTask = { opened += it }))
        tapAt(16f)
        assertEquals(0, count("link-menu"))
        assertEquals(emptyList<String>(), opened)
    }

    /** A title's links are pieces (RichTitle.svelte): Backspace takes one whole, typing beside it moves it. */
    // @feature:tasks.title
    @Test
    fun aTitlesLinkGoesWholeAndMovesWithWhatIsTyped() {
        val title = "See [docs](https://x.org/) now"
        val docs = NoteLink(4, 26, "https://x.org/", "https://x.org/", null, false, text = "docs")
        // Backspace after it (its last character) takes all of it.
        assertEquals("See  now" to emptyList<NoteLink>(), editTitle(title, title.removeRange(25, 26), listOf(docs)))
        // A selection over part of it and the text before takes it and that text.
        assertEquals("Sx now" to emptyList<NoteLink>(), editTitle(title, "Sx" + title.substring(10), listOf(docs)))
        // Typed before it, it moves; typed after it, it stays.
        assertEquals(listOf(docs.copy(from = 5, to = 27)), editTitle(title, "See !" + title.substring(4), listOf(docs)).second)
        assertEquals(title.substring(0, 26) + "!" + title.substring(26) to listOf(docs), editTitle(title, title.substring(0, 26) + "!" + title.substring(26), listOf(docs)))
    }
}
