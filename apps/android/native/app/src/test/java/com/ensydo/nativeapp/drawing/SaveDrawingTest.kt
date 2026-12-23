package com.ensydo.nativeapp.drawing

import android.net.Uri
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.AttachmentViewer
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.Hand
import com.ensydo.nativeapp.Notice
import com.ensydo.nativeapp.Viewing
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.TakenFiles
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A drawing's way from the editor to its task: open, drawn on, closed, its Undo; and what's kept when the app or the upload stops in between. */
// @feature:attachments.drawing
@RunWith(RobolectricTestRunner::class)
class SaveDrawingTest {
    @get:Rule
    val dir = TemporaryFolder()

    private val sent = CopyOnWriteArrayList<JSONObject>()
    private val discarded = CopyOnWriteArrayList<String>()
    private val scope = CoroutineScope(Dispatchers.Unconfined)
    private lateinit var files: FilesHub
    private lateinit var actions: AttachActions
    private lateinit var viewer: AttachmentViewer
    private lateinit var opened: File
    private val takenDir get() = File(dir.root, "taken")

    private fun drawing(n: Int) = """{"type":"excalidraw","elements":[{"id":"e$n"}]}"""

    /** A run of the app: nothing known but what's on disk. */
    @Before
    fun start() {
        files = FilesHub()
        actions = AttachActions(
            androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver,
            files,
            scope,
            TakenFiles(takenDir),
            { f -> Uri.fromFile(f) },
            io = Dispatchers.Unconfined,
        ) { e -> sent += e(); true }
        val transfers = File(dir.root, "transfers").apply { mkdirs() }
        opened = File(transfers, "t1.plain").apply { writeText(drawing(0)) }
        viewer = AttachmentViewer(
            resolve = { File(transfers, it) },
            discard = { discarded += it },
            transferName = { "t1" },
            send = { _, _, _ -> true },
            cancel = {},
            work = scope,
            drafts = { actions.drawings },
        )
    }

    /** The page's end, by hand. */
    private inner class Page(val v: Viewing.Drawing) {
        val heard = CopyOnWriteArrayList<JSONObject>()
        var now: String? = null
        private val port: DrawingSession.Port = DrawingSession.Port { text ->
            val m = JSONObject(text)
            heard += m
            if (m.getString("t") == "ask") say("scene", "id" to m.getInt("id"), "json" to now)
        }

        init {
            v.session.page(port, "en", false)
            say("ready")
            say("opened")
            until { v.session.state.value != DrawingSession.State.Loading }
        }

        fun say(t: String, vararg more: Pair<String, Any?>) = v.session.said(port, JSONObject().put("t", t).apply { more.forEach { (k, x) -> put(k, x ?: JSONObject.NULL) } }.toString())

        fun draw(n: Int) {
            now = drawing(n)
            say("draft", "json" to now)
            until { takenDir.walk().any { it.isFile && it.name.endsWith(".excalidraw") && it.readText() == now } }
        }
    }

    private fun until(what: () -> Boolean) {
        val end = System.nanoTime() + 10_000_000_000L
        while (!what()) {
            check(System.nanoTime() < end) { "it never came" }
            Thread.sleep(5)
        }
    }

    private fun open(removable: Boolean = true): Page {
        viewer.open("task", CardAttachment("a1", "Plan.excalidraw", "drawing", "row", "", "kb", "1"), removable = removable)
        viewer.ended(FilesNote.Done("open", "task", "t1", "a1", "opened", null, "t1.plain", "Plan.excalidraw", AttachActions.DRAWING_TYPE, 12))
        return Page(viewer.shown.value as Viewing.Drawing)
    }

    private fun close(p: Page) {
        viewer.leaveDrawing(p.v, 1000)
        until { viewer.shown.value == null }
    }

    private fun ended(sent: JSONObject, outcome: String, id: String?, code: String? = null): FilesNote.Done {
        val call = JSONObject().put("call", "replace").put("item", "task").put("id", sent.getString("id")).put("transfer", sent.getString("transfer"))
        val e = FilesNote.parse(JSONObject().put("op", "done").put("call", call).put("result", JSONObject().put("outcome", outcome).putOpt("id", id).putOpt("code", code))) as FilesNote.Done
        files.note(e)
        return e
    }

    private fun source(e: JSONObject) = File(Uri.parse(e.getString("source")).path!!)

    @Test
    fun whatWasDrawnTakesTheAttachmentsPlaceAndUndoBringsItBack() {
        val p = open()
        assertEquals(drawing(0), p.heard.single().getString("json"))
        p.draw(1)
        assertTrue(sent.isEmpty())
        p.now = drawing(2)
        close(p)
        val e = sent.single()
        assertEquals(listOf("replace", "a1", "task", "Plan.excalidraw", AttachActions.DRAWING_TYPE), listOf("event", "id", "item", "name", "kind").map(e::getString))
        assertEquals(drawing(2), source(e).readText())
        assertEquals(listOf("t1.plain"), discarded)

        val toast = actions.removed(ended(e, "replaced", "a2"))!!
        assertEquals("drawingSaved", toast.kind)
        val undo = AppViewModel.undoEvent(toast, 3000)
        assertEquals(listOf("putBack", "a1", "a2"), listOf("event", "old", "id").map(undo::getString))
        // Nothing of it stays on the phone.
        assertTrue(takenDir.walk().none { it.isFile })
    }

    @Test
    fun onlyLookedAtSavesNothing() {
        close(open())
        assertTrue(sent.isEmpty())
        assertTrue(files.kept.value.isEmpty())
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    fun offlineItStaysHereAndOpensAsItWasDrawn() {
        val p = open()
        p.draw(1)
        close(p)
        ended(sent.single(), "failed", null, "unreachable")
        assertEquals("Plan.excalidraw", files.kept.value.single().name)

        // Opened again, still not uploaded: the newer one, and only looked at it's tried again.
        val again = open()
        assertEquals(drawing(1), again.heard.single().getString("json"))
        assertTrue(files.kept.value.isEmpty())
        close(again)
        assertEquals(2, sent.size)
        assertEquals("a1", sent.last().getString("id"))
        assertEquals(drawing(1), source(sent.last()).readText())
        ended(sent.last(), "replaced", "a2")
        assertTrue(takenDir.walk().none { it.isFile })
    }

    @Test
    fun endedWhileDrawingTheNextRunOffersIt() {
        open().draw(1)
        start()
        actions.sweep(9000)
        val kept = files.kept.value.single()
        assertEquals("task", kept.item)
        actions.retry(kept.path, 9000)
        assertEquals("replace", sent.single().getString("event"))
        assertEquals(AttachActions.DRAWING_TYPE, sent.single().getString("kind"))
        assertEquals(drawing(1), source(sent.single()).readText())
    }

    @Test
    fun lockedWhileDrawingTheCardOffersIt() {
        open().draw(1)
        viewer.reset()
        assertNull(viewer.shown.value)
        assertEquals("task", files.kept.value.single().item)
        assertTrue(sent.isEmpty())
    }

    @Test
    fun removedWhileOpenNothingIsKept() {
        open().draw(1)
        viewer.forget("a1")
        assertNull(viewer.shown.value)
        assertTrue(files.kept.value.isEmpty())
        assertTrue(takenDir.walk().none { it.isFile })
    }

    @Test
    fun whenItCantBeWrittenItStaysOpenOnceAndSaysSo() {
        val p = open()
        // No folder can be made there.
        takenDir.writeText("")
        p.now = drawing(1)
        viewer.leaveDrawing(p.v, 1000)
        assertEquals(Notice.DrawingNotSaved, runBlocking { withTimeout(10_000) { viewer.notices.first() } })
        assertEquals(p.v, viewer.shown.value)
        close(p)
        assertTrue(sent.isEmpty())
    }

    @Test
    fun sharedItIsAsItIsNow() {
        val p = open()
        p.now = drawing(3)
        viewer.share(p.v)
        val h = runBlocking { withTimeout(10_000) { viewer.handOffs.first() } }
        assertEquals(Hand.Share, h.hand)
        assertEquals(drawing(3), h.file.readText())
        assertEquals(p.v, viewer.shown.value)
    }

    @Test
    fun aCommentsDrawingIsOnlyToLookAt() {
        val p = open(removable = false)
        assertTrue(p.heard.single().getBoolean("readOnly"))
        p.now = drawing(1)
        close(p)
        assertTrue(sent.isEmpty())
    }

    @Test
    fun anotherFileThatOpensLateDoesntTakeItAway() {
        val p = open()
        viewer.open("task", CardAttachment("p1", "Plan.pdf", "pdf", "row", "PDF", "MB", "9"))
        viewer.ended(FilesNote.Done("open", "task", "t1", "p1", "opened", null, "t2.plain", "Plan.pdf", "application/pdf", 12))
        assertEquals(p.v, viewer.shown.value)
        assertEquals(listOf("t2.plain"), discarded)
    }

    @Test
    fun aFileThatIsNoDrawingOffersOtherApps() {
        val p = open()
        viewer.cannotShow(p.v)
        assertTrue(viewer.shown.value is Viewing.Other)
        assertFalse("t1.plain" in discarded)
    }

    @Test
    fun itsNameIsAFilesName() {
        assertEquals("Drawing.excalidraw", AttachActions.drawingName(""))
        assertEquals("a_b.excalidraw", AttachActions.drawingName("a/b.excalidraw"))
        assertTrue(AttachActions.drawingName("ü".repeat(300)).toByteArray().size < 255)
    }
}
