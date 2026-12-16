// The native notes editor's Markdown through the binding (ensydo_core::markdown): a note read into
// the editor's document and written back as the web's editor writes it. The parity with the web
// is tested in Rust (crates/ensydo-core/tests/markdown_corpus.rs); this tests the Kotlin face.

import org.json.JSONObject
import uniffi.ensydo_core_uniffi.MarkdownException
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

    @Test
    fun refusesWhatIsNotADocument() {
        assertFailsWith<MarkdownException.Decode> { markdownSerialize("[]") }
    }
}
