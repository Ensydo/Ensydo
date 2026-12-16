package com.ensydo.nativeapp.notes

import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A Mermaid code block in the editor, against a fake renderer. */
@OptIn(ExperimentalTestApi::class)
class DiagramBlockTest : NotesComposeTest() {
    private fun row(text: String, diagram: Boolean = true) =
        NoteRow(listOf(0), RowKind.Code, 0, 0, NoteMarker.None, 0, null, text, emptyList(), diagram = diagram)

    private fun model(vararg rows: NoteRow) = NotesModel(rows.toList(), null, "{}", "", 0)

    private fun show(drawer: DiagramDrawer, model: NotesModel) = rule.setContent {
        EnsydoTheme { CompositionLocalProvider(LocalDiagrams provides drawer) { NotesEditorContent(model, { true }, { _, _, _ -> }) } }
    }

    private fun exists(tag: String) = count(tag) > 0

    // @feature:tasks.description-diagrams
    @Test
    fun aMermaidBlockShowsItsDiagramAndAnEditButton() {
        val renderer = FakeDiagramRenderer(size = 200f to 100f)
        show(DiagramDrawer(renderer), model(row("graph TD\n A-->B")))
        await { exists("diagram-picture-0") }
        rule.onNodeWithTag("diagram-picture-0").assertIsDisplayed()
        assertTrue(exists("diagram-edit-0"))
        // The code isn't shown beside it.
        assertEquals(0, count("notes-row-0"))
        assertEquals(listOf("graph TD\n A-->B" to false), renderer.calls.toList())
    }

    // @feature:tasks.description-diagrams
    @Test
    fun aDiagramThatCannotBeDrawnShowsANoteAndItsCode() {
        val renderer = FakeDiagramRenderer(answer = { _, _ -> DiagramResult.Failed("Parse error") })
        show(DiagramDrawer(renderer), model(row("graph TD\n A-->")))
        await { exists("diagram-error-0") }
        assertTrue(exists("notes-row-0"))
        assertEquals(0, count("diagram-picture-0"))
        assertEquals(0, count("diagram-edit-0"))
    }

    // @feature:tasks.description-diagrams
    @Test
    fun editShowsTheCodeWithTheDiagramUnderItAndDoneGoesBack() {
        show(DiagramDrawer(FakeDiagramRenderer()), model(row("graph TD\n A-->B")))
        await { exists("diagram-picture-0") }
        rule.onNodeWithTag("diagram-edit-0").performClick()
        await { exists("notes-row-0") }
        assertTrue(exists("diagram-picture-0"))
        assertEquals(0, count("diagram-edit-0"))
        rule.onNodeWithTag("diagram-done-0").performClick()
        await { !exists("notes-row-0") }
        assertTrue(exists("diagram-edit-0"))
    }

    // @feature:tasks.description-diagrams
    @Test
    fun anEditThatMovesTheCaretIntoTheBlockShowsItsCode() {
        var seq by mutableStateOf(3)
        var opened by mutableStateOf(true)
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalDiagrams provides DiagramDrawer(FakeDiagramRenderer())) {
                    DiagramBlock("graph TD\n A-->B", 0, listOf(0), opened, seq) { BasicText("code", Modifier.testTag("code")) }
                }
            }
        }
        // A caret that was there when the note opened doesn't open it.
        await { exists("diagram-picture-0") }
        assertEquals(0, count("code"))
        opened = false
        seq = 4
        rule.waitForIdle()
        assertEquals(0, count("code"))
        // Backspace in the paragraph under it puts the caret at its end.
        opened = true
        seq = 5
        await { exists("code") }
        assertTrue(exists("diagram-done-0"))
    }

    @Test
    fun otherCodeBlocksStayCode() {
        val renderer = FakeDiagramRenderer()
        show(DiagramDrawer(renderer), model(row("let x = 1;", diagram = false)))
        await { exists("notes-row-0") }
        assertEquals(0, count("diagram-0"))
        assertTrue(renderer.calls.isEmpty())
    }

    // @feature:tasks.description-diagrams
    @Test
    fun theSameDiagramIsNotDrawnAgainWhenItComesBack() {
        val renderer = FakeDiagramRenderer()
        val drawer = DiagramDrawer(renderer)
        var shown by mutableStateOf(true)
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalDiagrams provides drawer) {
                    if (shown) DiagramBlock("graph TD\n A-->B", 0, listOf(0)) {}
                }
            }
        }
        await { exists("diagram-picture-0") }
        shown = false
        rule.waitForIdle()
        shown = true
        await { exists("diagram-picture-0") }
        assertEquals(1, renderer.calls.size)
    }

    // @feature:tasks.description-diagrams
    @Test
    fun theDiagramFollowsItsTextAMomentAfterItChanges() {
        val renderer = FakeDiagramRenderer()
        var source by mutableStateOf("graph TD\n A-->B")
        rule.setContent {
            EnsydoTheme { CompositionLocalProvider(LocalDiagrams provides DiagramDrawer(renderer)) { DiagramBlock(source, 0, listOf(0)) {} } }
        }
        await { exists("diagram-picture-0") }
        source = "graph TD\n A-->B\n B-->C"
        rule.waitForIdle()
        // The last picture stays until the next one is there.
        assertTrue(exists("diagram-picture-0"))
        // (A quarter of a second after the typing stops.)
        rule.mainClock.advanceTimeBy(400)
        await { renderer.calls.size == 2 }
        assertEquals("graph TD\n A-->B\n B-->C", renderer.calls[1].first)
    }

    // @feature:tasks.description-diagrams
    @Test
    @Config(qualifiers = "night")
    fun theDarkThemeIsDrawnWithTheDarkColours() {
        val renderer = FakeDiagramRenderer()
        show(DiagramDrawer(renderer), model(row("graph TD\n A-->B")))
        await { exists("diagram-picture-0") }
        assertEquals(listOf("graph TD\n A-->B" to true), renderer.calls.toList())
    }
}
