package com.ensydo.nativeapp.notes

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/** The fields against a fake core: what they show when the core refuses, and where the focus goes. */
@OptIn(ExperimentalTestApi::class)
class NotesEditorFieldsTest : NotesComposeTest() {
    private fun text(tag: String) =
        rule.onNodeWithTag(tag).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.EditableText].text

    // The core refuses the edit: it answers with the same row and caret, and the field drops what was typed.
    @Test
    fun aRefusedEditTakesTheTypedTextBack() {
        val core = FakeNotesCore(fail = { true })
        rule.setContent { EnsydoTheme { NotesEditor("hello", {}, core = core) } }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        await { core.calls.isNotEmpty() }
        await { text("notes-row-0") == SENTINEL + "hello" }
        assertEquals(SENTINEL + "hello", text("notes-row-0"))
    }

    private val tables = NotesModel.parseOpen(
        javaClass.getResource("/notes-tables-sample.json")!!.readText(),
        javaClass.getResource("/notes-tables-sample.md")!!.readText(),
    )

    // A caret in code (the core put it there) is for the code's own field.
    // @feature:tasks.description
    @Test
    fun aCaretInCodeFocusesItsField() {
        val code = tables.rows.indexOfFirst { it.kind == RowKind.Code }
        val model = tables.copy(caret = NoteCaret(tables.rows[code].path, 0, null))
        rule.setContent { EnsydoTheme { NotesEditorContent(model, { true }, { _, _, _ -> }) } }
        await { count("notes-row-$code") > 0 }
        rule.onNodeWithTag("notes-row-$code").assertIsFocused()
    }

    // A table is one grid of cells, each a field of its own row.
    // @feature:tasks.description
    @Test
    fun aTableIsAGridOfFields() {
        rule.setContent { EnsydoTheme { NotesEditorContent(tables, { true }, { _, _, _ -> }) } }
        await { count("notes-table") > 0 }
        assertEquals(2, count("notes-table"))
        val cells = tables.rows.indices.filter { tables.rows[it].cell != null }
        assertEquals(18, cells.size)
        cells.forEach { assertEquals(1, count("notes-row-$it")) }
    }

    // Typing in a cell is an edit in the cell's row.
    // @feature:tasks.description
    @Test
    fun typingInACellEditsItsRow() {
        val sent = mutableListOf<Pair<List<Int>, EditOp>>()
        rule.setContent { EnsydoTheme { NotesEditorContent(tables, { true }, { path, op, _ -> sent += path to op }) } }
        val cell = tables.rows.indexOfFirst { it.cell?.row == 1 && it.cell?.col == 0 }
        await { count("notes-row-$cell") > 0 }
        rule.onNodeWithTag("notes-row-$cell").performTextInput("!")
        await { sent.isNotEmpty() }
        assertEquals(tables.rows[cell].path, sent.first().first)
        assertEquals(EditOp.Replace(0, 0, "!"), sent.first().second)
    }

    // The core answers Tab with the next cell's text selected: the field shows it selected.
    // @feature:tasks.description
    @Test
    fun theCoresSelectionOfACellsTextShows() {
        val cell = tables.rows.indexOfFirst { it.cell?.row == 1 && it.cell?.col == 1 }
        val len = tables.rows[cell].text.length
        val model = tables.copy(caret = NoteCaret(tables.rows[cell].path, len, null, anchor = 0))
        rule.setContent { EnsydoTheme { NotesEditorContent(model, { true }, { _, _, _ -> }) } }
        await { count("notes-row-$cell") > 0 }
        rule.onNodeWithTag("notes-row-$cell").assertIsFocused()
        val sel = rule.onNodeWithTag("notes-row-$cell").fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.TextSelectionRange]
        assertEquals(androidx.compose.ui.text.TextRange(1, len + 1), sel)
    }

    // Tab in a task's title: the description's last line takes the focus, its caret at its end (the web's `focus('end')`).
    // @feature:keys.title-fields
    @Test
    fun focusEndPutsTheCaretAtTheLastLinesEnd() {
        val row = { i: Int, text: String -> NoteRow(listOf(i), RowKind.Paragraph, 0, 0, NoteMarker.None, 0, null, text, emptyList()) }
        val model = NotesModel(listOf(row(0, "first"), row(1, "last line")), null, "{}", "", 0)
        val end = androidx.compose.runtime.mutableIntStateOf(0)
        rule.setContent { EnsydoTheme { NotesEditorContent(model, { true }, { _, _, _ -> }, focusEnd = end.intValue) } }
        await { count("notes-row-1") > 0 }
        end.intValue = 1
        await { runCatching { rule.onNodeWithTag("notes-row-1").assertIsFocused() }.isSuccess }
        val sel = rule.onNodeWithTag("notes-row-1").fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.TextSelectionRange]
        assertEquals(androidx.compose.ui.text.TextRange("last line".length + 1), sel)
    }

    private fun cellRow(path: List<Int>, text: String, col: Int, quote: Int = 0) = NoteRow(
        path, RowKind.TableCell, 0, 0, NoteMarker.None, 0,
        NoteCellPlace(listOf(0), 0, col, 1, 2, null, quote, 0), text, emptyList(),
    )

    // Enter in a cell that has another after it: the new line of that cell has the focus, not the next cell's field.
    // @feature:tasks.description
    @Test
    fun enterInANonLastCellFocusesTheNewLineOfThatCell() {
        val before = NotesModel(listOf(cellRow(listOf(0, 0, 0, 0), "a", 0), cellRow(listOf(0, 0, 1, 0), "b", 1)), null, "{}", "", 0)
        val after = NotesModel(
            listOf(cellRow(listOf(0, 0, 0, 0), "a", 0), cellRow(listOf(0, 0, 0, 1), "", 0), cellRow(listOf(0, 0, 1, 0), "b", 1)),
            NoteCaret(listOf(0, 0, 0, 1), 0, null), "{}", "", 1,
        )
        val model = androidx.compose.runtime.mutableStateOf(before)
        rule.setContent { EnsydoTheme { NotesEditorContent(model.value, { true }, { _, op, _ -> if (op is EditOp.Enter) model.value = after }) } }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTextInput("\n")
        await { count("notes-row-2") > 0 }
        rule.onNodeWithTag("notes-row-1").assertIsFocused()
    }

    // A table in a quote has its bar once, around the grid; its cells have none of their own.
    // @feature:tasks.description
    @Test
    fun aQuotedTableIsDrawnWithItsQuoteOutsideTheCells() {
        val model = NotesModel(listOf(cellRow(listOf(0, 0, 0, 0), "a", 0), cellRow(listOf(0, 0, 1, 0), "b", 1)).map { it.copy(cell = it.cell!!.copy(quote = 1)) }, null, "{}", "", 0)
        rule.setContent { EnsydoTheme { NotesEditorContent(model, { true }, { _, _, _ -> }) } }
        await { count("notes-table") > 0 }
        val table = rule.onNodeWithTag("notes-table").fetchSemanticsNode().boundsInRoot.left
        val editor = rule.onNodeWithTag("notes-editor").fetchSemanticsNode().boundsInRoot.left
        // The grid starts one quote step in.
        assertEquals(true, table > editor)
    }

    // The web's quote colour reaches into a quoted table's cells; a table outside a quote keeps the text's ink.
    // @feature:tasks.description
    @Test
    fun aQuotedTablesCellsAreInMutedInk() {
        val quoted = cellRow(listOf(0, 0, 0, 0), "a", 0).let { it.copy(cell = it.cell!!.copy(quote = 1)) }
        assertEquals(true, NotesLook.muted(quoted))
        assertEquals(false, NotesLook.muted(cellRow(listOf(0, 0, 0, 0), "a", 0)))
    }
}
