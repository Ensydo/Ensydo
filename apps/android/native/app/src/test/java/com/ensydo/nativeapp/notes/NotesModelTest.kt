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
}
