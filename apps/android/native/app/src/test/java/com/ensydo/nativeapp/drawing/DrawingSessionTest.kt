package com.ensydo.nativeapp.drawing

import com.ensydo.nativeapp.drawing.DrawingSession.State
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** What the app and its drawing page say to each other (the page's end: apps/web/e2e/drawing-page.spec.ts). */
// @feature:attachments.drawing
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class DrawingSessionTest {
    private fun file(n: Int) = """{"type":"excalidraw","elements":[{"id":"e$n"}]}"""

    private inner class Talk(test: TestScope, readOnly: Boolean = false, read: String? = file(0), fresh: Boolean = false) {
        val scope = CoroutineScope(StandardTestDispatcher(test.testScheduler))
        val kept = mutableListOf<String>()
        val heard = mutableListOf<JSONObject>()
        val session = DrawingSession(readOnly, scope, { read }, { kept += it }, fresh)
        var port = newPort()

        fun newPort() = DrawingSession.Port { heard += JSONObject(it) }
        fun say(t: String, vararg more: Pair<String, Any?>) = session.said(port, JSONObject().put("t", t).apply { more.forEach { (k, v) -> put(k, v ?: JSONObject.NULL) } }.toString())
        fun open() {
            session.page(port, "de", dark = true)
            say("ready")
            say("opened")
        }
    }

    private fun talk(readOnly: Boolean = false, read: String? = file(0), body: suspend TestScope.(Talk) -> Unit) = runTest {
        val t = Talk(this, readOnly, read)
        body(t)
        t.scope.cancel()
    }

    @Test
    fun thePageGetsTheDrawingOnceItIsReady() = talk { t ->
        t.session.page(t.port, "de", dark = true)
        runCurrent()
        assertTrue(t.heard.isEmpty())
        t.say("ready")
        runCurrent()
        val open = t.heard.single()
        assertEquals(listOf("open", file(0), "dark", "de", false), listOf("t", "json", "theme", "lang", "readOnly").map(open::get))
        assertEquals(State.Loading, t.session.state.value)
        t.say("opened")
        runCurrent()
        assertEquals(State.Open, t.session.state.value)
    }

    @Test
    fun aNewDrawingStartsEmptyAndIsNoFailure() = runTest {
        val t = Talk(this, read = null, fresh = true)
        t.open()
        runCurrent()
        assertTrue(t.heard.single().isNull("json"))
        assertEquals(State.Open, t.session.state.value)
        t.scope.cancel()
    }

    @Test
    fun closingAsksForTheDrawingAsItIs() = talk { t ->
        t.open()
        val scene = async { t.session.scene() }
        runCurrent()
        val ask = t.heard.last()
        assertEquals("ask", ask.getString("t"))
        t.say("scene", "id" to ask.getInt("id"), "json" to file(2))
        assertEquals(file(2) to true, scene.await().let { it.json to it.sure })
        assertTrue(t.session.changed.value)
    }

    @Test
    fun nothingDrawnIsNothingToSave() = talk { t ->
        t.open()
        val scene = async { t.session.scene() }
        runCurrent()
        t.say("scene", "id" to t.heard.last().getInt("id"), "json" to null)
        assertEquals(null to true, scene.await().let { it.json to it.sure })
        assertFalse(t.session.changed.value)
        assertTrue(t.kept.isEmpty())
    }

    @Test
    fun aPageThatHangsGivesWhatItGaveLastAndSaysItMayBeOlder() = talk { t ->
        t.open()
        t.say("draft", "json" to file(1))
        runCurrent()
        assertEquals(listOf(file(1)), t.kept)
        assertEquals(file(1) to false, t.session.scene().let { it.json to it.sure })
        assertEquals(DrawingSession.ASK_MS, testScheduler.currentTime)
    }

    @Test
    fun drawnOnButNeverGivenIsNotTakenForNothingDrawn() = talk { t ->
        t.open()
        t.say("changed")
        runCurrent()
        assertEquals(null to false, t.session.scene().let { it.json to it.sure })
        // Nor when the page dies while it's asked.
        val scene = async { t.session.scene() }
        runCurrent()
        t.session.gone()
        assertEquals(null to false, scene.await().let { it.json to it.sure })
    }

    @Test
    fun aPageThatHangsWithNothingDrawnLosesNothing() = talk { t ->
        t.open()
        assertEquals(null to true, t.session.scene().let { it.json to it.sure })
    }

    @Test
    fun whenTheRendererDiesANewPageGoesOnWithWhatWasDrawn() = talk { t ->
        t.open()
        t.say("draft", "json" to file(1))
        val old = t.port
        t.session.gone()
        runCurrent()
        assertEquals(1, t.session.generation.value)
        assertEquals(State.Loading, t.session.state.value)
        t.port = t.newPort()
        t.open()
        runCurrent()
        assertEquals(file(1), t.heard.last().getString("json"))
        // The dead one has nothing to say any more.
        t.session.said(old, JSONObject().put("t", "draft").put("json", file(9)).toString())
        runCurrent()
        assertEquals(listOf(file(1)), t.kept)
        // A page that keeps dying isn't made again and again.
        repeat(2) { t.session.gone() }
        runCurrent()
        assertEquals(State.Failed, t.session.state.value)
        assertEquals(file(1) to true, t.session.scene().let { it.json to it.sure })
    }

    @Test
    fun aPageThatNeverShowsTheDrawingFails() = talk { t ->
        t.session.page(t.port, "en", dark = false)
        advanceTimeBy(DrawingSession.LOAD_MS - 1)
        assertEquals(State.Loading, t.session.state.value)
        advanceTimeBy(2)
        assertEquals(State.Failed, t.session.state.value)
    }

    @Test
    fun aFileThatCantBeReadOrIsNoDrawingFails() {
        talk(read = null) { t ->
            t.open()
            runCurrent()
            assertEquals(State.Failed, t.session.state.value)
        }
        talk { t ->
            t.session.page(t.port, "en", dark = false)
            t.say("ready")
            t.say("failed")
            runCurrent()
            assertEquals(State.Failed, t.session.state.value)
        }
    }

    @Test
    fun onlyADrawingIsEverKept() = talk { t ->
        t.open()
        t.say("draft", "json" to "not a drawing")
        t.say("draft", "json" to """{"type":"other","elements":[]}""")
        t.say("draft", "json" to """{"type":"excalidraw"}""")
        t.say("draft", "json" to 5)
        t.say("draft")
        t.say("scene", "id" to 77, "json" to file(3))
        t.say("anything", "json" to file(3))
        // Deeper than the parser can go: no crash.
        val deep = "[".repeat(200_000)
        t.say("draft", "json" to """{"type":"excalidraw","elements":[$deep""")
        t.session.said(t.port, """{"t":$deep""")
        listOf("", "[]", "null", "{", "7").forEach { t.session.said(t.port, it) }
        runCurrent()
        assertTrue(t.kept.isEmpty())
        assertFalse(t.session.changed.value)
        assertEquals(State.Open, t.session.state.value)
    }

    @Test
    fun aDrawingToLookAtTakesNoChange() = talk(readOnly = true) { t ->
        t.open()
        t.say("changed")
        t.say("draft", "json" to file(1))
        runCurrent()
        assertTrue(t.heard.first().getBoolean("readOnly"))
        assertFalse(t.session.changed.value)
        assertTrue(t.kept.isEmpty())
        assertEquals(null to true, t.session.scene().let { it.json to it.sure })
    }

    @Test
    fun theColoursFollowTheAppAndEscapeCloses() = talk { t ->
        t.open()
        t.session.theme(true)
        t.session.theme(false)
        t.say("close")
        runCurrent()
        assertEquals(listOf("open", "theme"), t.heard.map { it.getString("t") })
        assertEquals("light", t.heard.last().getString("theme"))
        t.session.closes.first()
    }
}
