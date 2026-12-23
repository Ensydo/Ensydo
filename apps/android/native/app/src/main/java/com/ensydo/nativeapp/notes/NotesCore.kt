package com.ensydo.nativeapp.notes

import com.ensydo.nativeapp.core.rust
import org.json.JSONArray
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.markdownCopy
import uniffi.ensydo_core_uniffi.markdownCopyHtml
import uniffi.ensydo_core_uniffi.markdownEdit
import uniffi.ensydo_core_uniffi.markdownOpen
import uniffi.ensydo_core_uniffi.titleLinks
import uniffi.ensydo_core_uniffi.titleReplaceLink

/**
 * The Markdown part of the Rust core, as the editor's state calls it: plain functions with no state
 * (`crates/ensydo-core-uniffi/src/markdown.rs`). Called on the state's own thread, never the main one.
 * A test passes a fake.
 */
interface NotesCore {
    /** A note's Markdown opened: `{"doc":…,"rows":[…]}`. */
    fun open(markdown: String): String

    /** An edit of [doc] at [caret] (JSON, as the core's `Caret` and `Edit`): `{"doc","caret","rows","markdown","cells"}`. */
    fun edit(doc: String, caret: String, edit: String): String

    /** A task title's links: `[{"from","to","text","url","task"?,"bare"}]` (the core's `title_links`). */
    fun titleLinks(title: String): String = "[]"

    /** The title with its link [from]–[to] changed to [text] linking to [href], or to plain text without one. */
    fun replaceTitleLink(title: String, from: Int, to: Int, text: String, href: String?): String = title

    /** The text a copy of the [caret]'s range of table cells (or the picture it selects) puts on the clipboard; null without one. */
    fun copy(doc: String, caret: String): String? = null

    /** The HTML table a copy of the [caret]'s range of table cells puts on the clipboard beside the text; null without a range. */
    fun copyHtml(doc: String, caret: String): String? = null
}

/** The real core (equal for one server, so a state made for it is kept); [server] is the address of the server the user is signed in to (the core finds the links to its tasks). */
data class UniffiNotesCore(private val server: String) : NotesCore {
    override fun open(markdown: String): String = rust { markdownOpen(markdown, server) }
    override fun edit(doc: String, caret: String, edit: String): String = rust { markdownEdit(doc, caret, edit, server) }
    override fun titleLinks(title: String): String = rust { titleLinks(title, server) }
    override fun replaceTitleLink(title: String, from: Int, to: Int, text: String, href: String?): String =
        rust { titleReplaceLink(title, from.toUInt(), to.toUInt(), text, href) }
    override fun copy(doc: String, caret: String): String? = rust { markdownCopy(doc, caret) }
    override fun copyHtml(doc: String, caret: String): String? = rust { markdownCopyHtml(doc, caret) }
}

/**
 * The core's JSON for a caret in the row at [path] (its [stored] marks, when the core gave some for
 * this row; [table] when the core said the table before it is selected whole; [cells], the anchor
 * cell of the range of cells the core selected; [node], the start of the picture the core selected
 * as a node, sent as `anchor` with `node`; [undo], the input rule the core's last answer ran, which
 * a Backspace right after it undoes).
 */
fun caretJson(
    path: List<Int>,
    offset: Int,
    stored: String?,
    table: Boolean = false,
    cells: List<Int>? = null,
    node: Int? = null,
    undo: String? = null,
): String = JSONObject().apply {
    put("path", JSONArray(path))
    put("offset", offset)
    if (stored != null) put("stored", JSONArray(stored))
    if (table) put("table", true)
    if (cells != null) put("cells", JSONArray(cells))
    if (node != null) put("anchor", node).put("node", true)
    if (undo != null) put("undo", JSONObject(undo))
}.toString()

/** The core's JSON for [caret] as it answered it: its marks, the table, the range of cells, the picture it selected and the rule it ran. */
fun caretJson(caret: NoteCaret): String =
    caretJson(caret.path, caret.offset, caret.stored, caret.table, caret.cells, caret.nodeAnchor, caret.undo)

/** The core's JSON for an edit. */
fun EditOp.toJson(): String = JSONObject().apply {
    when (val op = this@toJson) {
        is EditOp.Replace -> put("op", "replace").put("from", op.from).put("to", op.to).put("text", op.text)
        is EditOp.Enter -> put("op", "enter")
        is EditOp.ShiftEnter -> put("op", "shiftEnter")
        is EditOp.Paste -> put("op", "paste").put("text", op.text).also { if (op.html != null) put("html", op.html) }
        EditOp.Backspace -> put("op", "backspace")
        is EditOp.Tab -> put("op", "tab")
        is EditOp.ShiftTab -> put("op", "shiftTab")
        EditOp.ToggleCheck -> put("op", "toggleCheck")
        is EditOp.SetLink -> put("op", "setLink").put("from", op.from).put("to", op.to).put("text", op.text).put("href", op.href)
        is EditOp.Unlink -> put("op", "unlink").put("from", op.from).put("to", op.to)
        is EditOp.SelectCells -> put("op", "selectCells").put("dir", op.dir.json)
        is EditOp.DragCells -> put("op", "dragCells").put("table", JSONArray(op.table)).put("anchor", JSONArray(op.anchor)).put("head", JSONArray(op.head))
        is EditOp.ExtendCells -> put("op", "extendCells").put("table", JSONArray(op.table)).put("head", JSONArray(op.head))
        is EditOp.Arrow -> put("op", "arrow").put("dir", op.dir.json)
        is EditOp.ToggleMark -> put("op", "toggleMark").put("mark", op.mark).also { if (op.anchor != null) put("anchor", op.anchor) }
        EditOp.Cut -> put("op", "cut")
    }
}.toString()
