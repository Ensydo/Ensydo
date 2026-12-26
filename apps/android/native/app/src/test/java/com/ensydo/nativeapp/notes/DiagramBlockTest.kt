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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.EnsydoTheme
import android.os.Looper
import androidx.compose.runtime.snapshots.Snapshot
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.Shadows.shadowOf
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

    // The drawer draws on its own thread and hands the answer to the main looper, which a Robolectric test runs by
    // hand: wait for its drawings to finish, run what they posted, and let Compose catch up, until nothing draws and
    // every answer is back on the main thread (it is posted a moment after its drawing's job is done).
    private fun settle(drawer: DiagramDrawer) {
        val end = System.nanoTime() + 10_000_000_000L
        do {
            check(System.nanoTime() < end) { "the diagrams didn't settle" }
            rule.waitForIdle()
            val busy = runBlocking { withTimeout(10_000) { drawer.settle() } }
            shadowOf(Looper.getMainLooper()).idle()
        } while (busy)
        rule.waitForIdle()
    }

    // @feature:tasks.description-diagrams
    @Test
    fun aMermaidBlockShowsItsDiagramAndAnEditButton() {
        val renderer = FakeDiagramRenderer(size = 200f to 100f)
        val drawer = DiagramDrawer(renderer)
        show(drawer, model(row("graph TD\n A-->B")))
        settle(drawer)
        rule.onNodeWithTag("diagram-picture-0").assertIsDisplayed()
        assertTrue(exists("diagram-edit-0"))
        // The code isn't shown beside it.
        assertEquals(0, count("notes-row-0"))
        assertEquals(listOf("graph TD\n A-->B" to false), renderer.calls.toList())
    }

    // @feature:tasks.description-diagrams
    @Test
    fun aTapShowsTheDiagramFullSizeAndCloseGoesBack() {
        val drawer = DiagramDrawer(FakeDiagramRenderer(size = 200f to 100f))
        show(drawer, model(row("graph TD\n A-->B")))
        settle(drawer)
        rule.onNodeWithTag("diagram-picture-0").performClick()
        settle(drawer)
        rule.onNodeWithTag("diagram-viewer-picture").assertIsDisplayed()
        rule.onNodeWithTag("viewer-close").performClick()
        settle(drawer)
        assertEquals(0, count("diagram-viewer-picture"))
        assertTrue(exists("diagram-picture-0"))
    }

    // @feature:tasks.description-diagrams
    @Test
    fun aDiagramThatCannotBeDrawnShowsANoteAndItsCode() {
        val renderer = FakeDiagramRenderer(answer = { _, _ -> DiagramResult.Failed("Parse error") })
        val drawer = DiagramDrawer(renderer)
        show(drawer, model(row("graph TD\n A-->")))
        settle(drawer)
        assertTrue(exists("diagram-error-0"))
        assertTrue(exists("notes-row-0"))
        assertEquals(0, count("diagram-picture-0"))
        assertEquals(0, count("diagram-edit-0"))
    }

    // @feature:tasks.description-diagrams
    @Test
    fun editShowsTheCodeWithTheDiagramUnderItAndDoneGoesBack() {
        val drawer = DiagramDrawer(FakeDiagramRenderer())
        show(drawer, model(row("graph TD\n A-->B")))
        settle(drawer)
        rule.onNodeWithTag("diagram-edit-0").performClick()
        settle(drawer)
        assertTrue(exists("notes-row-0"))
        assertTrue(exists("diagram-picture-0"))
        assertEquals(0, count("diagram-edit-0"))
        rule.onNodeWithTag("diagram-done-0").performClick()
        settle(drawer)
        assertEquals(0, count("notes-row-0"))
        assertTrue(exists("diagram-edit-0"))
    }

    /** The button is small and lies on the picture: a finger next to it means the button, not the picture. */
    // @feature:tasks.description-diagrams
    @Test
    fun aFingerNextToEditStillHitsIt() {
        val drawer = DiagramDrawer(FakeDiagramRenderer(size = 2000f to 1000f))
        show(drawer, model(row("graph TD\n A-->B")))
        settle(drawer)
        rule.onNodeWithTag("diagram-0").performTouchInput { click(Offset(right - 3.dp.toPx(), 3.dp.toPx())) }
        settle(drawer)
        assertEquals(0, count("diagram-viewer-picture"))
        assertTrue(exists("diagram-done-0"))
    }

    /** The room for a finger is laid over the page, not added to it. */
    // @feature:tasks.description-diagrams
    @Test
    fun aFlatDiagramIsNoTallerForItsButton() {
        val drawer = DiagramDrawer(FakeDiagramRenderer(size = 2000f to 50f))
        show(drawer, model(row("graph TD\n A-->B")))
        settle(drawer)
        val block = rule.onNodeWithTag("diagram-0").getUnclippedBoundsInRoot()
        assertTrue("${block.height}", block.height < 48.dp)
        val edit = rule.onNodeWithTag("diagram-edit-0").getUnclippedBoundsInRoot()
        assertTrue("${edit.width} ${edit.height}", edit.width >= 48.dp && edit.height >= 48.dp)
        rule.onNodeWithTag("diagram-edit-0").performTouchInput { click(Offset(centerX, bottom - 2.dp.toPx())) }
        settle(drawer)
        assertTrue(exists("diagram-done-0"))
    }

    // @feature:tasks.description-diagrams
    @Test
    fun anEditThatMovesTheCaretIntoTheBlockShowsItsCode() {
        var seq by mutableStateOf(3)
        var opened by mutableStateOf(true)
        val drawer = DiagramDrawer(FakeDiagramRenderer())
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalDiagrams provides drawer) {
                    DiagramBlock("graph TD\n A-->B", 0, listOf(0), opened, seq) { BasicText("code", Modifier.testTag("code")) }
                }
            }
        }
        // A caret that was there when the note opened doesn't open it.
        settle(drawer)
        assertTrue(exists("diagram-picture-0"))
        assertEquals(0, count("code"))
        opened = false
        seq = 4
        settle(drawer)
        assertEquals(0, count("code"))
        // Backspace in the paragraph under it puts the caret at its end.
        opened = true
        seq = 5
        settle(drawer)
        assertTrue(exists("code"))
        assertTrue(exists("diagram-done-0"))
    }

    @Test
    fun otherCodeBlocksStayCode() {
        val renderer = FakeDiagramRenderer()
        val drawer = DiagramDrawer(renderer)
        show(drawer, model(row("let x = 1;", diagram = false)))
        settle(drawer)
        assertTrue(exists("notes-row-0"))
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
        settle(drawer)
        assertTrue(exists("diagram-picture-0"))
        shown = false
        settle(drawer)
        shown = true
        settle(drawer)
        assertTrue(exists("diagram-picture-0"))
        assertEquals(1, renderer.calls.size)
    }

    // @feature:tasks.description-diagrams
    @Test
    fun theDiagramFollowsItsTextAMomentAfterItChanges() {
        val renderer = FakeDiagramRenderer()
        val drawer = DiagramDrawer(renderer)
        var source by mutableStateOf("graph TD\n A-->B")
        rule.setContent {
            EnsydoTheme { CompositionLocalProvider(LocalDiagrams provides drawer) { DiagramBlock(source, 0, listOf(0)) {} } }
        }
        settle(drawer)
        assertTrue(exists("diagram-picture-0"))
        source = "graph TD\n A-->B\n B-->C"
        settle(drawer)
        // The last picture stays until the next one is there.
        assertTrue(exists("diagram-picture-0"))
        // (A quarter of a second after the typing stops.)
        rule.mainClock.advanceTimeBy(400)
        settle(drawer)
        assertEquals(2, renderer.calls.size)
        assertEquals("graph TD\n A-->B\n B-->C", renderer.calls[1].first)
    }

    // @feature:tasks.description-diagrams
    @Test
    @Config(qualifiers = "night")
    fun theDarkThemeIsDrawnWithTheDarkColours() {
        val renderer = FakeDiagramRenderer()
        val drawer = DiagramDrawer(renderer)
        show(drawer, model(row("graph TD\n A-->B")))
        settle(drawer)
        assertTrue(exists("diagram-picture-0"))
        assertEquals(listOf("graph TD\n A-->B" to true), renderer.calls.toList())
    }

    // The drawing is done on the drawer's thread; the block's state is written on the main thread only, else the
    // composition it starts runs on that thread too (CalledFromWrongThreadException, a corrupt SlotTable).
    // @feature:tasks.description-diagrams
    @Test
    fun aDrawingComesBackToTheMainThread() {
        val main = Looper.getMainLooper().thread
        val writers = java.util.Collections.synchronizedSet(mutableSetOf<Thread>())
        val observer = Snapshot.registerGlobalWriteObserver { writers += Thread.currentThread() }
        try {
            val drawer = DiagramDrawer(FakeDiagramRenderer())
            show(drawer, model(row("graph TD\n A-->B")))
            settle(drawer)
            assertTrue(exists("diagram-picture-0"))
        } finally {
            observer.dispose()
        }
        assertEquals(setOf(main), writers.toSet())
    }
}
