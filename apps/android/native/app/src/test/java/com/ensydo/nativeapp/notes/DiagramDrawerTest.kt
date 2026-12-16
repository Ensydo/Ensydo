package com.ensydo.nativeapp.notes

import androidx.compose.ui.graphics.ImageBitmap
import com.ensydo.nativeapp.ui.EnsydoColors
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

/** The drawer in front of the renderer: what it keeps, what it asks for twice. */
// @feature:tasks.description-diagrams
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DiagramDrawerTest {
    private val light = DiagramTheme.of(EnsydoColors(false))
    private val dark = DiagramTheme.of(EnsydoColors(true))

    @Test
    fun aDiagramIsDrawnOncePerTextAndTheme() = runBlocking {
        val renderer = FakeDiagramRenderer()
        val drawer = DiagramDrawer(renderer)
        assertNull(drawer.peek("graph TD\n A-->B", light))
        val first = drawer.draw("graph TD\n A-->B", light)
        assertSame(first, drawer.draw("graph TD\n A-->B", light))
        assertSame(first, drawer.peek("graph TD\n A-->B", light))
        assertEquals(1, renderer.calls.size)
        // Another theme, another text: drawn again.
        drawer.draw("graph TD\n A-->B", dark)
        drawer.draw("graph TD\n A-->C", light)
        assertEquals(listOf("graph TD\n A-->B" to false, "graph TD\n A-->B" to true, "graph TD\n A-->C" to false), renderer.calls.toList())
    }

    @Test
    fun theSameDiagramAskedTwiceAtOnceIsDrawnOnce() = runBlocking {
        val renderer = FakeDiagramRenderer().also { it.gate = CompletableDeferred() }
        val drawer = DiagramDrawer(renderer)
        val a = async { drawer.draw("graph TD\n A-->B", light) }
        val b = async { drawer.draw("graph TD\n A-->B", light) }
        kotlinx.coroutines.delay(50)
        renderer.gate!!.complete(Unit)
        assertSame(a.await(), b.await())
        assertEquals(1, renderer.calls.size)
    }

    @Test
    fun aDiagramMermaidCannotDrawStaysFailed() = runBlocking {
        val renderer = FakeDiagramRenderer(answer = { _, _ -> DiagramResult.Failed("Parse error on line 2") })
        val drawer = DiagramDrawer(renderer)
        val r = drawer.draw("graph TD\n A-->", light) as DiagramResult.Failed
        assertEquals("Parse error on line 2", r.message)
        drawer.draw("graph TD\n A-->", light)
        assertEquals(1, renderer.calls.size)
    }

    @Test
    fun aRendererThatIsNotThereIsTriedAgainNextTime() = runBlocking {
        var up = false
        val renderer = FakeDiagramRenderer(answer = { _, _ -> if (up) null else DiagramResult.Failed("no WebView", transient = true) })
        val drawer = DiagramDrawer(renderer)
        assertTrue(drawer.draw("graph TD\n A-->B", light) is DiagramResult.Failed)
        assertNull(drawer.peek("graph TD\n A-->B", light))
        up = true
        assertTrue(drawer.draw("graph TD\n A-->B", light) is DiagramResult.Drawn)
        assertEquals(2, renderer.calls.size)
    }

    @Test
    fun aThrowingRendererFailsTheDrawingNotTheApp() = runBlocking {
        val renderer = object : DiagramRenderer {
            override suspend fun render(source: String, theme: DiagramTheme, density: Float): DiagramResult = error("boom")
        }
        val r = DiagramDrawer(renderer).draw("graph TD\n A-->B", light) as DiagramResult.Failed
        assertEquals("boom", r.message)
        assertTrue(r.transient)
    }

    @Test
    fun aStuckDrawIsDroppedAndTheNextDiagramIsDrawn() = runBlocking {
        val renderer = object : DiagramRenderer {
            var resets = 0
            var stuckCalls = 0
            override suspend fun render(source: String, theme: DiagramTheme, density: Float): DiagramResult {
                if (source == "stuck") {
                    stuckCalls++
                    kotlinx.coroutines.awaitCancellation()
                }
                return DiagramResult.Drawn(ImageBitmap(2, 2), 10f, 10f)
            }

            override fun reset() { resets++ }
        }
        val drawer = DiagramDrawer(renderer, timeoutMs = 100)
        val stuck = drawer.draw("stuck", light) as DiagramResult.Failed
        assertEquals("timed out", stuck.message)
        assertEquals(1, renderer.resets)
        // The next diagram isn't kept waiting.
        assertTrue(drawer.draw("next", light) is DiagramResult.Drawn)
        // And the stuck one is failed for the session: no loop of retries.
        assertTrue(drawer.draw("stuck", light) is DiagramResult.Failed)
        assertEquals(1, renderer.stuckCalls)
    }

    @Test
    fun theOldestPicturesGoWhenTheyTakeTooMuch() = runBlocking {
        // 16 bytes each (2 × 2 px), room for two.
        val drawer = DiagramDrawer(FakeDiagramRenderer(image = { ImageBitmap(2, 2) }), maxBytes = 32)
        drawer.draw("a", light)
        drawer.draw("b", light)
        drawer.draw("a", light) // a is the newest now
        drawer.draw("c", light)
        assertNotNull(drawer.peek("a", light))
        assertNull(drawer.peek("b", light))
        assertNotNull(drawer.peek("c", light))
    }

    @Test
    fun theSizeIsKnownBeforeItIsDrawnAgain() = runBlocking {
        val drawer = DiagramDrawer(FakeDiagramRenderer(size = 320f to 180f))
        assertNull(drawer.knownSize("graph TD\n A-->B"))
        drawer.draw("graph TD\n A-->B", light)
        assertEquals(320f to 180f, drawer.knownSize("graph TD\n A-->B"))
    }

    @Test
    fun theThemeIsTheTokensAsOpaqueHex() {
        assertEquals("#ffffff", light.background)
        assertEquals("#0a0a0a", light.foreground)
        // The dark border is white at 9 %: Mermaid needs the colour it looks like on the page.
        assertEquals("#252528", dark.background)
        assertEquals("#39393b", dark.border)
        assertTrue(dark.dark && !light.dark)
    }
}
