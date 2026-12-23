package com.ensydo.nativeapp.notes

import java.util.concurrent.AbstractExecutorService
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject

/** An executor that runs what it was given when the test says so, in order. */
class ManualExecutor : AbstractExecutorService() {
    val queue = ArrayDeque<Runnable>()
    private var down = false
    override fun execute(command: Runnable) { queue.addLast(command) }
    fun runOne() = queue.removeFirst().run()
    fun runAll() { while (queue.isNotEmpty()) runOne() }
    override fun shutdown() { down = true }
    override fun shutdownNow(): MutableList<Runnable> { down = true; return queue.toMutableList().also { queue.clear() } }
    override fun isShutdown() = down
    override fun isTerminated() = down && queue.isEmpty()
    override fun awaitTermination(timeout: Long, unit: TimeUnit) = true
}

/**
 * A core that makes a document of counts: every edit makes the next one, with one row `edit<n>`
 * and the Markdown `md<n>`. It records what it was called with, in order.
 */
class FakeNotesCore(
    private val fail: (Int) -> Boolean = { false },
    /** The caret after edit n: its path and offset. */
    private val caretAfter: (Int) -> Pair<List<Int>, Int> = { listOf(0) to 1 },
    /** The rows after edit n: path, text and whether it is code. */
    /** The other end of the selection after edit n, if any (Tab into a table cell). */
    private val anchorAfter: (Int) -> Int? = { null },
    private val rowsAfter: (Int) -> List<Triple<List<Int>, String, Boolean>> = { n -> listOf(Triple(listOf(0), "edit$n", false)) },
    /** The anchor cell of the range of table cells the core selected after edit n, if any (its table: the caret's path without its last 3). */
    private val cellsAfter: (Int) -> List<Int>? = { null },
    /** Whether the caret's anchor..offset after edit n is a picture selected as a node. */
    private val nodeAfter: (Int) -> Boolean = { false },
    /** The input rule edit n ran, as the core's `Caret.undo` (JSON), if any. */
    private val undoAfter: (Int) -> String? = { null },
    /** Whether edit n only moves (an arrow key): the document stays, and is written the core's way. */
    private val moves: (Int) -> Boolean = { false },
) : NotesCore {
    val calls = mutableListOf<Triple<String, String, String>>()

    /** The carets a copy was asked at. */
    val copies = mutableListOf<String>()

    override fun copy(doc: String, caret: String): String? {
        copies += caret
        val o = JSONObject(caret)
        return if (o.has("cells") || o.optBoolean("node")) "copied" else null
    }

    override fun copyHtml(doc: String, caret: String): String? =
        if (JSONObject(caret).has("cells")) "<table>copied</table>" else null

    private fun row(text: String, check: Boolean = false, path: List<Int> = listOf(0), code: Boolean = false) = JSONObject()
        .put("path", JSONArray(path))
        .put("kind", if (code) "code" else "paragraph").put("level", 0).put("depth", 0).put("quote", 0)
        .put("marker", JSONObject().put("type", if (check) "check" else "none").also { if (check) it.put("checked", false) })
        .put("text", text).put("spans", JSONArray())

    override fun open(markdown: String): String =
        JSONObject().put("doc", JSONObject().put("n", 0)).put("rows", JSONArray().put(row(markdown))).toString()

    override fun edit(doc: String, caret: String, edit: String): String {
        calls += Triple(doc, caret, edit)
        val n = JSONObject(doc).getInt("n") + 1
        if (fail(n)) error("refused")
        return JSONObject()
            .put("doc", JSONObject().put("n", if (moves(n)) n - 1 else n))
            .put("caret", caretAfter(n).let { (path, offset) -> JSONObject().put("path", JSONArray(path)).put("offset", offset).also { o -> anchorAfter(n)?.let { o.put("anchor", it) } } })
            .put("rows", JSONArray().also { a -> rowsAfter(n).forEach { (path, text, code) -> a.put(row(text, path = path, code = code)) } })
            .put("markdown", "md$n")
            .also { o -> if (nodeAfter(n)) o.getJSONObject("caret").put("node", true) }
            .also { o -> undoAfter(n)?.let { o.getJSONObject("caret").put("undo", JSONObject(it)) } }
            .also { o ->
                val anchor = cellsAfter(n) ?: return@also
                val (path, _) = caretAfter(n)
                o.getJSONObject("caret").put("cells", JSONArray(anchor))
                val (r, col) = path[path.size - 3] to path[path.size - 2]
                o.put(
                    "cells",
                    JSONObject().put("table", JSONArray(path.dropLast(3))).put("top", minOf(r, anchor[0])).put("left", minOf(col, anchor[1]))
                        .put("bottom", maxOf(r, anchor[0])).put("right", maxOf(col, anchor[1])),
                )
            }
            .toString()
    }
}
