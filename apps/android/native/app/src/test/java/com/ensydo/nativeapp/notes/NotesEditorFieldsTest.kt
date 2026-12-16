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

    // A caret in code (the core put it there) is not for a field: the next row with one has the focus.
    @Test
    fun aCaretInAnOnlyShownRowFocusesTheNextFieldAndDoesNotCrash() {
        val json = javaClass.getResource("/notes-sample.json")!!.readText()
        val model = NotesModel.parseOpen(json, "").let { m ->
            val code = m.rows.indexOfFirst { it.kind == RowKind.Code }
            m.copy(caret = NoteCaret(m.rows[code].path, 0, null))
        }
        val next = model.rows.indexOfFirst { it.path == model.caret!!.path } + 1
        rule.setContent { EnsydoTheme { NotesEditorContent(model, { true }, { _, _, _ -> }) } }
        await { count("notes-row-$next") > 0 }
        rule.onNodeWithTag("notes-row-$next").assertIsFocused()
    }
}
