package com.ensydo.nativeapp.notes

import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.ExtractedTextRequest
import android.view.inputmethod.InputConnection
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.withKeyDown
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The caret goes through a note's lines as through one text (7TLYPFDU), by keys and by a keyboard app's slide. */
@OptIn(ExperimentalTestApi::class)
class LineCrossingTest : NotesComposeTest() {
    private lateinit var view: View
    private val sent = mutableListOf<EditOp>()

    private fun row(i: Int, text: String, marker: NoteMarker = NoteMarker.None, kind: RowKind = RowKind.Paragraph, diagram: Boolean = false) =
        NoteRow(listOf(i), kind, 0, if (marker == NoteMarker.None) 0 else 1, marker, 0, null, text, emptyList(), diagram = diagram)

    private fun cell(col: Int, text: String) =
        NoteRow(listOf(0, 0, col, 0), RowKind.TableCell, 0, 0, NoteMarker.None, 0, NoteCellPlace(listOf(0), 0, col, 1, 2, null, 0, 0), text, emptyList())

    private fun show(vararg rows: NoteRow, width: Int = 300, direction: LayoutDirection = LayoutDirection.Ltr) {
        rule.setContent {
            view = LocalView.current
            CompositionLocalProvider(LocalLayoutDirection provides direction) {
                EnsydoTheme { NotesEditorContent(NotesModel(rows.toList(), null, "{}", "", 0), { true }, { _, op, _ -> sent += op }, Modifier.width(width.dp)) }
            }
        }
        await { count("notes-row-0") > 0 }
    }

    private fun node(i: Int) = rule.onNodeWithTag("notes-row-$i")

    /** The caret in line [i], in the line's own places. */
    private fun put(i: Int, from: Int, to: Int = from) {
        node(i).requestFocus()
        node(i).performSemanticsAction(SemanticsActions.SetSelection) { it(from + 1, to + 1, false) }
        rule.waitForIdle()
    }

    private fun at(i: Int, from: Int, to: Int = from) {
        rule.waitForIdle()
        node(i).assertIsFocused()
        assertEquals(TextRange(from + 1, to + 1), node(i).fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange])
    }

    private fun press(i: Int, key: Key) = node(i).performKeyInput { pressKey(key) }

    /** The keyboard app's connection to the field with the focus, a new one as it gets with each field. */
    private fun keyboard(): InputConnection {
        rule.waitForIdle()
        return rule.runOnIdle { view.onCreateInputConnection(EditorInfo())!! }
    }

    /** A slide of [steps] on the space bar as keyboards do it: a place in the text it's shown, never one past it. */
    private fun slide(steps: Int) = repeat(kotlin.math.abs(steps)) {
        val ic = keyboard()
        rule.runOnIdle {
            val all = ic.getExtractedText(ExtractedTextRequest(), 0)
            val to = (all.selectionEnd + if (steps > 0) 1 else -1).coerceIn(0, all.text.length)
            ic.setSelection(to, to)
        }
    }

    // @feature:tasks.description
    @Test
    fun arrowsGoPastALinesEndsInBothDirections() {
        show(row(0, "one"), row(1, ""), row(2, "two"))
        put(0, 3)
        press(0, Key.DirectionRight)
        at(1, 0)
        press(1, Key.DirectionRight)
        at(2, 0)
        press(2, Key.DirectionLeft)
        at(1, 0)
        press(1, Key.DirectionLeft)
        at(0, 3)
        assertEquals(emptyList<EditOp>(), sent)
    }

    // The first line's start and the last one's end are the text's.
    // @feature:tasks.description
    @Test
    fun theCaretStaysAtTheTextsEnds() {
        show(row(0, "one"), row(1, "two"))
        put(0, 0)
        press(0, Key.DirectionLeft)
        at(0, 0)
        slide(-2)
        at(0, 0)
        put(1, 3)
        press(1, Key.DirectionRight)
        at(1, 3)
        slide(2)
        at(1, 3)
    }

    // @feature:tasks.description
    @Test
    fun aSlideOnTheSpaceBarGoesThroughTheLinesAndBack() {
        show(row(0, "ab"), row(1, ""), row(2, "cd"))
        put(0, 1)
        slide(5)
        at(2, 2)
        slide(-5)
        at(0, 1)
        assertEquals(emptyList<EditOp>(), sent)
    }

    // @feature:tasks.description @feature:tasks.checklist-mode
    @Test
    fun aSlideGoesThroughAChecklist() {
        show(row(0, "milk", NoteMarker.Check(false)), row(1, "eggs", NoteMarker.Check(true)))
        put(0, 4)
        slide(1)
        at(1, 0)
        slide(-1)
        at(0, 4)
        assertEquals(emptyList<EditOp>(), sent)
    }

    // Selected text is the line's: an arrow drops the selection first, and one with Shift doesn't leave the line.
    // @feature:tasks.description
    @Test
    fun aSelectionStaysInItsLine() {
        show(row(0, "one"), row(1, "two"))
        put(0, 1, 3)
        press(0, Key.DirectionRight)
        at(0, 3)
        put(0, 1, 3)
        node(0).performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.DirectionRight) } }
        at(0, 1, 3)
        val ic = keyboard()
        rule.runOnIdle { ic.setSelection(2, 5) }
        at(0, 1, 3)
        rule.runOnIdle { ic.setSelection(5, 5) }
        at(0, 3)
    }

    // Left goes on through a text that runs from right to left; the slide counts characters, whichever way they run.
    // @feature:tasks.description
    @Test
    fun rightToLeftTextIsCrossedTheOtherWay() {
        show(row(0, "שלום"), row(1, "עולם"), direction = LayoutDirection.Rtl)
        put(0, 4)
        press(0, Key.DirectionLeft)
        at(1, 0)
        press(1, Key.DirectionRight)
        at(0, 4)
        slide(1)
        at(1, 0)
    }

    // The same words where the app runs left to right: the field's own arrows go by the paragraph, and so does the crossing.
    // @feature:tasks.description
    @Test
    fun rightToLeftWordsInALeftToRightAppGoAsTheFieldsArrows() {
        show(row(0, "שלום"), row(1, "עולם"))
        put(0, 3)
        press(0, Key.DirectionRight)
        at(0, 4)
        press(0, Key.DirectionRight)
        at(1, 0)
        press(1, Key.DirectionLeft)
        at(0, 4)
    }

    // Up and down keep their place across.
    // @feature:tasks.description
    @Test
    fun upAndDownGoToTheLineAboveAndBelow() {
        show(row(0, "aaaaaa"), row(1, "aaaaaa"))
        put(0, 3)
        press(0, Key.DirectionDown)
        at(1, 3)
        press(1, Key.DirectionUp)
        at(0, 3)
    }

    // A line that wraps is left from its last drawn line only.
    // @feature:tasks.description
    @Test
    fun downInAWrappedLineStaysInItFirst() {
        val long = "aaaa ".repeat(20).trim()
        show(row(0, long), row(1, "b"), width = 200)
        put(0, 0)
        press(0, Key.DirectionDown)
        rule.waitForIdle()
        node(0).assertIsFocused()
        put(0, long.length)
        press(0, Key.DirectionDown)
        rule.waitForIdle()
        node(1).assertIsFocused()
    }

    // A place far past the end is the end (a keyboard's End key); only from there it goes on.
    // @feature:tasks.description
    @Test
    fun aJumpStopsAtTheLinesEndFirst() {
        show(row(0, "one"), row(1, "two"))
        put(0, 1)
        val ic = keyboard()
        rule.runOnIdle { ic.setSelection(9, 9) }
        at(0, 3)
        rule.runOnIdle { ic.setSelection(0, 0) }
        at(0, 0)
    }

    // The keyboard app sees that the text goes on, and only while it does.
    // @feature:tasks.description
    @Test
    fun theKeyboardIsShownTheLineBreakWhileALineFollows() {
        show(row(0, "one"), row(1, "two"))
        put(0, 1)
        val first = keyboard()
        rule.runOnIdle {
            assertEquals("ne\n", first.getTextAfterCursor(20, 0).toString())
            assertEquals("n", first.getTextAfterCursor(1, 0).toString())
            assertEquals("ne\n", first.getSurroundingText(9, 9, 0)!!.text.toString().takeLast(3))
        }
        put(1, 1)
        val last = keyboard()
        rule.runOnIdle { assertEquals("wo", last.getTextAfterCursor(20, 0).toString()) }
    }

    // What was being typed stays when the caret leaves the line.
    // @feature:tasks.description
    @Test
    fun aWordBeingTypedIsKept() {
        show(row(0, "one"), row(1, "two"))
        put(0, 3)
        val ic = keyboard()
        rule.runOnIdle { ic.setComposingText(" mor", 1) }
        rule.runOnIdle { ic.setSelection(9, 9) }
        at(1, 0)
        assertEquals(SENTINEL + "one mor", node(0).fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
        assertEquals(" mor", sent.filterIsInstance<EditOp.Replace>().joinToString("") { it.text })
    }

    // In a table the core says where a slide goes, as for an arrow.
    // @feature:tasks.description
    @Test
    fun aSlideOutOfACellAsksTheCore() {
        show(cell(0, "a"), cell(1, "b"))
        await { count("notes-row-1") > 0 }
        put(0, 1)
        slide(1)
        assertEquals(listOf<EditOp>(EditOp.Arrow(CellDir.Right, 1)), sent)
        put(1, 0)
        slide(-1)
        assertTrue(sent.last() == EditOp.Arrow(CellDir.Left, 0))
    }
}
