package com.ensydo.nativeapp.notes

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/** What a row of the editor is (the core's `RowKind`). */
enum class RowKind { Paragraph, Heading, Code, TableCell, TableHeader }

/** What is drawn beside a row (the core's `Marker`). */
@Immutable
sealed interface NoteMarker {
    data object None : NoteMarker
    data object Bullet : NoteMarker
    data class Number(val n: Long) : NoteMarker
    data class Check(val checked: Boolean) : NoteMarker
}

/** A mark on a span (the core's `SpanMark`). */
@Immutable
sealed interface NoteMark {
    data object Bold : NoteMark
    data object Italic : NoteMark
    data object Strike : NoteMark
    data object Code : NoteMark
    data class Link(val href: String) : NoteMark
}

/** A marked stretch of a row's text, in UTF-16 units. */
@Immutable
data class NoteSpan(val from: Int, val to: Int, val marks: List<NoteMark>)

/**
 * A link of a row as the core classifies it: [url] is where it opens (null: not an address the
 * app opens), [task] the code of the task it points to (a chip), [bare] that its text is just its
 * address or the code, so the chip shows the task's title instead. A [picture] (the core's
 * `pictures`: one U+FFFC in the text) is shown as that text in a link's look, and opens its
 * address when tapped, as the web's editor's `PictureLink`.
 */
@Immutable
data class NoteLink(
    val from: Int,
    val to: Int,
    val href: String,
    val url: String?,
    val task: String?,
    val bare: Boolean,
    val picture: String? = null,
    /** A title's link: the words it shows (a task title's links are pieces, `RichTitle.svelte`). */
    val text: String? = null,
    /** It points to one of the server's tasks or lists: the app opens it itself, not the browser. */
    val app: Boolean = false,
    /** The code of the task's comment it points to (`#c-<code>`): opened, the card shows that one, lit. */
    val comment: String? = null,
)

/** Where a table cell's row sits (the core's `CellPlace`): [table] is the table's path, [align] the column's. */
@Immutable
data class NoteCellPlace(
    val table: List<Int>,
    val row: Int,
    val col: Int,
    val rows: Int,
    val cols: Int,
    val align: String?,
    /** The block quotes and list levels around the table: drawn once around the grid. */
    val quote: Int = 0,
    val depth: Int = 0,
)

/** One textblock of the note, as the core's `rows` gives it. */
@Immutable
data class NoteRow(
    val path: List<Int>,
    val kind: RowKind,
    val level: Int,
    val depth: Int,
    val marker: NoteMarker,
    val quote: Int,
    val cell: NoteCellPlace? = null,
    val text: String,
    val spans: List<NoteSpan>,
    val links: List<NoteLink> = emptyList(),
    /** A code block drawn as a diagram (a Mermaid one: the core says), its [text] being the diagram's source. */
    val diagram: Boolean = false,
)

/**
 * Where the caret is: a row's path and the offset in it, [anchor] the other end of a selection in
 * the row, [table] whether the table right before the row is selected whole (Backspace after a
 * table selects it, the next one deletes it), [node] whether [anchor]..[offset] is a picture
 * selected as a node, [undo] what Backspace right after an input rule restores: the core's `Caret`.
 */
@Immutable
data class NoteCaret(
    val path: List<Int>,
    val offset: Int,
    val stored: String?,
    val anchor: Int? = null,
    val table: Boolean = false,
    /** The anchor cell (`[row, column]`) of the range of table cells the core selected; the caret's cell is its head. */
    val cells: List<Int>? = null,
    /** [anchor]..[offset] is one picture (a U+FFFC) the core selected as a node (an arrow onto it: `Caret.node`). */
    val node: Boolean = false,
    /**
     * The edit ran an input rule (`**a**`, `- `, …): what Backspace right after it restores (the
     * core's `Caret.undo`, its JSON as it came: only the core reads it, and decides).
     */
    val undo: String? = null,
) {
    /** The path of the table selected whole, if one is. */
    val selectedTable: List<Int>? get() = if (table && path.isNotEmpty() && path.last() > 0) path.dropLast(1) + (path.last() - 1) else null

    /** The start of the picture selected as a node, if one is (as the core reads it back: right before [offset]). */
    val nodeAnchor: Int? get() = anchor?.takeIf { node && it + 1 == offset }
}

/** The range of table cells the core selected, as it says to draw it: the table and the rows and columns it spans. */
@Immutable
data class NoteCellRange(val table: List<Int>, val top: Int, val left: Int, val bottom: Int, val right: Int) {
    /** Whether the cell at [row], [col] of [table] is in it. */
    fun has(table: List<Int>, row: Int, col: Int) = table == this.table && row in top..bottom && col in left..right
}

/** A table cell: its place and the indexes of its rows (a cell can hold several blocks). */
@Immutable
data class NoteTableCell(val row: Int, val col: Int, val align: String?, val header: Boolean, val lines: List<Int>)

/** A table: the cells in reading order. */
@Immutable
data class NoteTable(val path: List<Int>, val rows: Int, val cols: Int, val cells: List<NoteTableCell>, val quote: Int = 0, val depth: Int = 0)

/** What the editor lays out one after the other: a row on its own, or a whole table. */
@Immutable
sealed interface NoteBlock {
    data class Line(val index: Int) : NoteBlock
    data class Table(val table: NoteTable) : NoteBlock
}

/** The rows grouped into blocks: the rows of one table become one [NoteBlock.Table]. */
fun noteBlocks(rows: List<NoteRow>): List<NoteBlock> {
    val out = ArrayList<NoteBlock>()
    var i = 0
    while (i < rows.size) {
        val place = rows[i].cell
        if (place == null) {
            out += NoteBlock.Line(i)
            i++
            continue
        }
        var end = i
        while (end < rows.size && rows[end].cell?.table == place.table) end++
        val cells = ArrayList<NoteTableCell>()
        for (j in i until end) {
            val c = rows[j].cell ?: continue
            val last = cells.lastOrNull()
            if (last != null && last.row == c.row && last.col == c.col) {
                cells[cells.lastIndex] = last.copy(lines = last.lines + j)
            } else {
                cells += NoteTableCell(c.row, c.col, c.align, rows[j].kind == RowKind.TableHeader, listOf(j))
            }
        }
        out += NoteBlock.Table(NoteTable(place.table, place.rows, place.cols, cells, place.quote, place.depth))
        i = end
    }
    return out
}

/**
 * The note as the editor draws it: the core's rows and caret, and the document and Markdown they
 * came from. [seq] is the number of the last edit this answers (0 for the note as opened).
 */
@Immutable
data class NotesModel(
    val rows: List<NoteRow>,
    val caret: NoteCaret?,
    val doc: String,
    val markdown: String,
    val seq: Int,
    /** The range of table cells selected, as the core says to draw it. */
    val cells: NoteCellRange? = null,
) {
    /** The rows grouped into lines and tables, worked out once with the model (off the main thread). */
    val blocks: List<NoteBlock> = noteBlocks(rows)

    /** The index of the row at [path], or -1. */
    fun indexOf(path: List<Int>): Int = rows.indexOfFirst { it.path == path }

    companion object {
        /** The answer of the core's `markdownOpen`: `{"doc":…,"rows":[…]}`. Off the main thread. */
        fun parseOpen(json: String, markdown: String): NotesModel {
            val o = JSONObject(json)
            return NotesModel(parseRows(o.getJSONArray("rows")), null, o.getJSONObject("doc").toString(), markdown, 0)
        }

        /** The answer of the core's `markdownEdit`: `{"doc","caret","rows","markdown"}`. Off the main thread. */
        fun parseEdit(json: String, seq: Int): NotesModel {
            val o = JSONObject(json)
            return NotesModel(
                rows = parseRows(o.getJSONArray("rows")),
                caret = parseCaret(o.getJSONObject("caret")),
                doc = o.getJSONObject("doc").toString(),
                markdown = o.getString("markdown"),
                seq = seq,
                cells = o.optJSONObject("cells")?.let {
                    NoteCellRange(ints(it.getJSONArray("table")), it.getInt("top"), it.getInt("left"), it.getInt("bottom"), it.getInt("right"))
                },
            )
        }

        /** A task title's links (the core's `titleLinks`), as pieces of the card's title field. Off the main thread. */
        fun parseTitleLinks(json: String): List<NoteLink> = parseTitleLinks(JSONArray(json))

        /** The same of an array in a screen's JSON (a checklist line's). */
        fun parseTitleLinks(a: JSONArray): List<NoteLink> =
            List(a.length()) { i ->
                val o = a.getJSONObject(i)
                val url = o.getString("url")
                NoteLink(o.getInt("from"), o.getInt("to"), url, url, o.optString("task").ifEmpty { null }, o.optBoolean("bare"), text = o.getString("text"), app = o.optBoolean("app"))
            }

        /** A caret from the core's JSON. */
        fun parseCaret(o: JSONObject): NoteCaret =
            NoteCaret(
                ints(o.getJSONArray("path")),
                o.getInt("offset"),
                o.optJSONArray("stored")?.toString(),
                if (o.has("anchor")) o.getInt("anchor") else null,
                o.optBoolean("table"),
                o.optJSONArray("cells")?.let { ints(it) },
                o.optBoolean("node"),
                o.optJSONObject("undo")?.toString(),
            )

        /** The rows of a `rows` array. */
        fun parseRows(a: JSONArray): List<NoteRow> = List(a.length()) { parseRow(a.getJSONObject(it)) }

        private fun ints(a: JSONArray) = List(a.length()) { a.getInt(it) }

        private fun parseRow(o: JSONObject): NoteRow {
            val spans = o.getJSONArray("spans")
            return NoteRow(
                path = ints(o.getJSONArray("path")),
                kind = when (o.getString("kind")) {
                    "heading" -> RowKind.Heading
                    "code" -> RowKind.Code
                    "tableCell" -> RowKind.TableCell
                    "tableHeader" -> RowKind.TableHeader
                    else -> RowKind.Paragraph
                },
                level = o.getInt("level"),
                depth = o.getInt("depth"),
                marker = parseMarker(o.getJSONObject("marker")),
                quote = o.getInt("quote"),
                cell = o.optJSONObject("cell")?.let(::parseCell),
                diagram = o.optBoolean("diagram"),
                text = o.getString("text"),
                spans = List(spans.length()) { parseSpan(spans.getJSONObject(it)) },
                links = (o.optJSONArray("links")?.let { a -> List(a.length()) { parseLink(a.getJSONObject(it)) } } ?: emptyList()) +
                    (o.optJSONArray("pictures")?.let { a -> List(a.length()) { parsePicture(a.getJSONObject(it)) } } ?: emptyList()),
            )
        }

        private fun parseCell(o: JSONObject) = NoteCellPlace(
            ints(o.getJSONArray("table")),
            o.getInt("row"),
            o.getInt("col"),
            o.getInt("rows"),
            o.getInt("cols"),
            if (o.isNull("align") || !o.has("align")) null else o.getString("align"),
            o.optInt("quote"),
            o.optInt("depth"),
        )

        private fun parseMarker(o: JSONObject): NoteMarker = when (o.getString("type")) {
            "bullet" -> NoteMarker.Bullet
            "number" -> NoteMarker.Number(o.getLong("n"))
            "check" -> NoteMarker.Check(o.getBoolean("checked"))
            else -> NoteMarker.None
        }

        private fun parsePicture(o: JSONObject) = o.getInt("at").let { at ->
            NoteLink(at, at + 1, o.optString("src"), if (o.isNull("url")) null else o.getString("url"), null, false, o.getString("text"))
        }

        private fun parseLink(o: JSONObject) = NoteLink(
            o.getInt("from"),
            o.getInt("to"),
            o.optString("href"),
            if (o.isNull("url")) null else o.getString("url"),
            if (o.isNull("task")) null else o.getString("task"),
            o.optBoolean("bare"),
            app = o.optBoolean("app"),
            comment = if (o.isNull("comment")) null else o.getString("comment"),
        )

        private fun parseSpan(o: JSONObject): NoteSpan {
            val marks = o.getJSONArray("marks")
            return NoteSpan(
                o.getInt("from"),
                o.getInt("to"),
                List(marks.length()) {
                    val m = marks.getJSONObject(it)
                    when (m.getString("type")) {
                        "bold" -> NoteMark.Bold
                        "italic" -> NoteMark.Italic
                        "strike" -> NoteMark.Strike
                        "code" -> NoteMark.Code
                        else -> NoteMark.Link(m.optString("href"))
                    }
                },
            )
        }
    }
}
