// The native notes editor's Markdown through the binding (ensydo_core::markdown): a note read into
// the editor's document and written back as the web's editor writes it. The parity with the web
// is tested in Rust (crates/ensydo-core/tests/markdown_corpus.rs); this tests the Kotlin face.

import org.json.JSONObject
import uniffi.ensydo_core_uniffi.MarkdownException
import uniffi.ensydo_core_uniffi.markdownApply
import uniffi.ensydo_core_uniffi.markdownEdit
import uniffi.ensydo_core_uniffi.markdownOpen
import uniffi.ensydo_core_uniffi.markdownParse
import uniffi.ensydo_core_uniffi.markdownSerialize
import java.util.concurrent.Executors
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/** Off the main thread, as the app calls them. */
private val worker = Executors.newSingleThreadExecutor()

class MarkdownTest {
    @Test
    fun readsANoteAndWritesItBack() {
        val note = "# Groceries\n\n- [ ] milk\n- [x] eggs"
        val doc = worker.submit<String> { markdownParse(note) }.get()
        val list = JSONObject(doc).getJSONArray("content").getJSONObject(1)
        assertEquals("taskList", list.getString("type"))
        assertEquals(true, list.getJSONArray("content").getJSONObject(1).getJSONObject("attrs").getBoolean("checked"))
        assertEquals(note, worker.submit<String> { markdownSerialize(doc) }.get())
    }

    // Enter at the end of a checklist item makes the next, unchecked one, as the web's editor does
    // (the parity is tested in Rust: crates/ensydo-core/tests/markdown_edits.rs).
    @Test
    fun enterInAChecklistMakesTheNextItem() {
        val doc = worker.submit<String> { markdownParse("- [x] milk") }.get()
        val caret = """{"path":[0,0,0],"offset":4}"""
        val result = worker.submit<String> { markdownApply(doc, caret, """{"op":"enter"}""") }.get()
        val out = JSONObject(result)
        val path = out.getJSONObject("caret").getJSONArray("path")
        assertEquals(listOf(0, 1, 0), (0 until path.length()).map { path.getInt(it) })
        assertEquals(0, out.getJSONObject("caret").getInt("offset"))
        val items = out.getJSONObject("doc").getJSONArray("content").getJSONObject(0).getJSONArray("content")
        assertEquals(2, items.length())
        assertEquals(false, items.getJSONObject(1).getJSONObject("attrs").getBoolean("checked"))
        val written = worker.submit<String> { markdownSerialize(out.getJSONObject("doc").toString()) }.get()
        assertEquals("- [x] milk\n- [ ] \n\n", written)
    }

    // What the editor's one call per keystroke gives (rows.rs): the rows to draw and the Markdown to save.
    @Test
    fun opensANoteAsRowsAndEditsItWithRowsAndMarkdown() {
        val opened = JSONObject(worker.submit<String> { markdownOpen("- [ ] milk", "") }.get())
        val row = opened.getJSONArray("rows").getJSONObject(0)
        assertEquals("milk", row.getString("text"))
        assertEquals("check", row.getJSONObject("marker").getString("type"))
        val doc = opened.getJSONObject("doc").toString()
        val edit = """{"op":"replace","from":4,"to":4,"text":"!"}"""
        val out = JSONObject(worker.submit<String> { markdownEdit(doc, """{"path":[0,0,0],"offset":4}""", edit, "") }.get())
        assertEquals("milk!", out.getJSONArray("rows").getJSONObject(0).getString("text"))
        // (Its end as it was written: no empty line added.)
        assertEquals("- [ ] milk!", out.getString("markdown"))
        assertEquals(5, out.getJSONObject("caret").getInt("offset"))
    }

    @Test
    fun refusesWhatIsNotADocument() {
        assertFailsWith<MarkdownException.Decode> { markdownSerialize("[]") }
    }
}
