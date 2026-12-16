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
 * address or the code, so the chip shows the task's title instead.
 */
@Immutable
data class NoteLink(val from: Int, val to: Int, val href: String, val url: String?, val task: String?, val bare: Boolean)

/** One textblock of the note, as the core's `rows` gives it. */
@Immutable
data class NoteRow(
    val path: List<Int>,
    val kind: RowKind,
    val level: Int,
    val depth: Int,
    val marker: NoteMarker,
    val quote: Int,
    val readOnly: Boolean,
    val text: String,
    val spans: List<NoteSpan>,
    val links: List<NoteLink> = emptyList(),
)

/** Where the caret is: a row's path and the offset in it (the core's `Caret`). */
@Immutable
data class NoteCaret(val path: List<Int>, val offset: Int, val stored: String?)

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
) {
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
            )
        }

        /** A caret from the core's JSON. */
        fun parseCaret(o: JSONObject): NoteCaret =
            NoteCaret(ints(o.getJSONArray("path")), o.getInt("offset"), o.optJSONArray("stored")?.toString())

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
                readOnly = o.getBoolean("readOnly"),
                text = o.getString("text"),
                spans = List(spans.length()) { parseSpan(spans.getJSONObject(it)) },
                links = o.optJSONArray("links")?.let { a -> List(a.length()) { parseLink(a.getJSONObject(it)) } } ?: emptyList(),
            )
        }

        private fun parseMarker(o: JSONObject): NoteMarker = when (o.getString("type")) {
            "bullet" -> NoteMarker.Bullet
            "number" -> NoteMarker.Number(o.getLong("n"))
            "check" -> NoteMarker.Check(o.getBoolean("checked"))
            else -> NoteMarker.None
        }

        private fun parseLink(o: JSONObject) = NoteLink(
            o.getInt("from"),
            o.getInt("to"),
            o.optString("href"),
            if (o.isNull("url")) null else o.getString("url"),
            if (o.isNull("task")) null else o.getString("task"),
            o.optBoolean("bare"),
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
