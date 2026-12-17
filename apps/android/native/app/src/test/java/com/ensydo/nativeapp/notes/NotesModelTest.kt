package com.ensydo.nativeapp.notes

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The model as the core's answers make it: table cells, selections and the blocks the editor lays out. */
@RunWith(RobolectricTestRunner::class)
class NotesModelTest {
    private val tables = NotesModel.parseOpen(
        javaClass.getResource("/notes-tables-sample.json")!!.readText(),
        javaClass.getResource("/notes-tables-sample.md")!!.readText(),
    )

    // @feature:tasks.description
    @Test
    fun theRowsOfATableAreOneBlockOfCells() {
        val blocks = tables.blocks
        // A paragraph, a table, the code, a second table and the empty paragraph after it.
        assertEquals(5, blocks.size)
        val t = (blocks[1] as NoteBlock.Table).table
        assertEquals(4, t.rows)
        assertEquals(3, t.cols)
        assertEquals(12, t.cells.size)
        assertEquals(true, t.cells.take(3).all { it.header })
        assertEquals(listOf("left", "center", "right"), t.cells.take(3).map { it.align })
        assertEquals(RowKind.Code, tables.rows[(blocks[2] as NoteBlock.Line).index].kind)
    }

    @Test
    fun aCaretMayHaveAnAnchor() {
        val c = NotesModel.parseCaret(org.json.JSONObject("""{"path":[1,0],"offset":4,"anchor":0}"""))
        assertEquals(0, c.anchor)
        assertNull(NotesModel.parseCaret(org.json.JSONObject("""{"path":[1],"offset":4}""")).anchor)
    }

    // @feature:tasks.description
    @Test
    fun aTableKeepsItsQuoteAndListLevelAroundIt() {
        val row = """{"path":[0,0,0,0],"kind":"tableCell","level":0,"depth":0,"marker":{"type":"none"},"quote":0,
            "cell":{"table":[0],"row":0,"col":0,"rows":1,"cols":1,"align":null,"quote":2,"depth":1},"text":"a","spans":[]}"""
        val m = NotesModel.parseOpen("{\"doc\":{},\"rows\":[$row]}", "")
        val t = (m.blocks.single() as NoteBlock.Table).table
        assertEquals(2 to 1, t.quote to t.depth)
    }

    // A picture the core selected as a node is read off its caret and sent back as it came; a
    // plain selection's anchor (Tab into a cell) is not, as the core reads it only with `node`.
    // @feature:tasks.description
    @Test
    fun aPictureSelectedAsANodeRoundTrips() {
        val caret = NotesModel.parseCaret(org.json.JSONObject("""{"path":[0],"offset":4,"anchor":3,"node":true}"""))
        assertEquals(true, caret.node)
        assertEquals(3, caret.nodeAnchor)
        val sent = org.json.JSONObject(caretJson(caret))
        assertEquals(3, sent.getInt("anchor"))
        assertEquals(true, sent.getBoolean("node"))
        assertEquals(4, sent.getInt("offset"))
        val plain = NotesModel.parseCaret(org.json.JSONObject("""{"path":[0],"offset":4,"anchor":1}"""))
        assertNull(plain.nodeAnchor)
        assertEquals(false, org.json.JSONObject(caretJson(plain)).has("anchor"))
    }

    // The input rule the core ran is read off its caret as it came and sent back as it was.
    // @feature:tasks.description
    @Test
    fun anInputRulesUndoRoundTrips() {
        val undo = """{"at":[0],"index":0,"count":1,"nodes":[{"type":"text","text":"**a*"}],"path":[0],"from":4,"to":4,"text":"*","after":1}"""
        val caret = NotesModel.parseCaret(org.json.JSONObject("""{"path":[0],"offset":1,"stored":[],"undo":$undo}"""))
        assertEquals(org.json.JSONObject(undo).toString(), caret.undo)
        val sent = org.json.JSONObject(caretJson(caret))
        assertEquals(org.json.JSONObject(undo).toString(), sent.getJSONObject("undo").toString())
        assertEquals(false, org.json.JSONObject(caretJson(caret.copy(undo = null))).has("undo"))
        assertNull(NotesModel.parseCaret(org.json.JSONObject("""{"path":[0],"offset":1}""")).undo)
    }
}
