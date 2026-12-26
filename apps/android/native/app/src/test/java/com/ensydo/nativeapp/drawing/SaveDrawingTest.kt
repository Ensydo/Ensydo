package com.ensydo.nativeapp.drawing

import android.net.Uri
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.AttachmentViewer
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.CommentFiles
import com.ensydo.nativeapp.DraftFiles
import com.ensydo.nativeapp.Hand
import com.ensydo.nativeapp.Notice
import com.ensydo.nativeapp.PickedFile
import com.ensydo.nativeapp.core.UndoToast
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
import kotlinx.coroutines.withTimeoutOrNull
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
    private lateinit var cards: DraftFiles
    private lateinit var comments: CommentFiles
    /** Whether a core is there to take a removal. */
    private var core = true
    private val takenDir get() = File(dir.root, "taken")

    private fun drawing(n: Int) = """{"type":"excalidraw","elements":[{"id":"e$n"}]}"""

    /** A run of the app: nothing known but what's on disk. */
    @Before
    fun start() {
        files = FilesHub()
        cards = DraftFiles()
        comments = CommentFiles(files::transferName, gone = { actions.discardTaken(it) }) { e -> sent += e(); true }
        actions = AttachActions(
            androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver,
            files,
            scope,
            TakenFiles(takenDir),
            { f -> Uri.fromFile(f) },
            drafts = cards,
            io = Dispatchers.Unconfined,
            forComment = comments::add,
            inComments = comments::own,
            forgetComments = comments::forget,
        ) { e -> (e().also { sent += it }.optString("event") != "remove") || core }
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
        var hangs = false
        private val port: DrawingSession.Port = DrawingSession.Port { text ->
            val m = JSONObject(text)
            heard += m
            if (m.getString("t") == "ask" && !hangs) say("scene", "id" to m.getInt("id"), "json" to now)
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
            // Written, and the drawing's own by now: the app does the two in one step of its file work, here a test could come in between.
            until { takenDir.walk().any { it.isFile && it.name.endsWith(".excalidraw") && it.readText() == now && actions.drawings.has(it) } }
        }
    }

    private fun until(what: () -> Boolean) {
        val end = System.nanoTime() + 10_000_000_000L
        while (!what()) {
            check(System.nanoTime() < end) { "it never came" }
            Thread.sleep(5)
        }
    }

    private fun open(removable: Boolean = true, id: String = "a1"): Page {
        viewer.open("task", CardAttachment(id, "Plan.excalidraw", "drawing", "row", "", "kb", "1"), removable = removable)
        viewer.ended(FilesNote.Done("open", "task", "t1", id, "opened", null, "t1.plain", "Plan.excalidraw", AttachActions.DRAWING_TYPE, 12))
        return Page(viewer.shown.value as Viewing.Drawing)
    }

    private fun close(p: Page) {
        viewer.leaveDrawing(p.v, 1000)
        until { viewer.shown.value == null && p.v.draft.over }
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

    /** The attachment is removed, as the app does it; the core's answer. */
    private fun remove(): UndoToast {
        viewer.forget("a1")
        assertTrue(actions.remove("task", "a1", 2000))
        return actions.removed(FilesNote.Done("remove", "task", null, "a1", "removed", null, null, null, null, null))!!
    }

    private fun nothingOnThePhone() = takenDir.walk().none { it.isFile }

    @Test
    fun removedWhileOpenNothingIsKeptOnceItsUndoIsGone() {
        open().draw(1)
        val toast = remove()
        assertNull(viewer.shown.value)
        assertTrue(files.kept.value.isEmpty())
        assertFalse(nothingOnThePhone())
        actions.toastGone(toast)
        assertTrue(nothingOnThePhone())
    }

    @Test
    fun aRemovalsUndoBringsWhatWasDrawnBackToo() {
        open().draw(1)
        val toast = remove()
        actions.undoing(toast)
        actions.toastGone(toast)
        actions.removed(FilesNote.Done("restore", "task", null, "a1", "restored", null, null, null, null, null))
        assertEquals("task", files.kept.value.single().item)
        assertEquals(drawing(1), open().heard.single().getString("json"))
    }

    @Test
    fun whenItCantBeRemovedWhatWasDrawnIsOffered() {
        open().draw(1)
        core = false
        viewer.forget("a1")
        assertFalse(actions.remove("task", "a1", 2000))
        assertEquals(drawing(1), File(files.kept.value.single().path).readText())
    }

    @Test
    fun openedAgainWhileItUploadsItGoesOnFromThereAndTakesThatOnesPlace() {
        val p = open()
        p.draw(1)
        close(p)
        val first = sent.single()
        val again = open()
        assertEquals(drawing(1), again.heard.single().getString("json"))
        again.draw(2)
        close(again)
        // The one before it is still on its way: nothing is sent yet, and opened again it's the newest.
        assertEquals(1, sent.size)
        val third = open()
        assertEquals(drawing(2), third.heard.single().getString("json"))
        close(third)
        ended(first, "replaced", "a2")
        until { sent.size == 2 }
        val second = sent.last()
        assertEquals("a2", second.getString("id"))
        assertEquals(drawing(2), source(second).readText())
        ended(second, "replaced", "a3")
        assertTrue(files.kept.value.isEmpty())
        assertTrue(nothingOnThePhone())
    }

    @Test
    fun whenTheOneBeforeDidntUploadOnlyTheNewestIsOffered() {
        val p = open()
        p.draw(1)
        close(p)
        val again = open()
        again.draw(2)
        close(again)
        ended(sent.first(), "failed", null, "unreachable")
        until { sent.size == 2 }
        assertEquals("a1", sent.last().getString("id"))
        ended(sent.last(), "failed", null, "unreachable")
        assertEquals(drawing(2), File(files.kept.value.single().path).readText())
        assertEquals(1, takenDir.walk().count { it.name.endsWith(".excalidraw") })
    }

    @Test
    fun threeInARowEachTakeTheLastOnesPlaceEvenWhenTheMiddleOneFails() {
        val p = open()
        p.draw(1)
        close(p)
        val b = open()
        b.draw(2)
        close(b)
        val c = open()
        c.draw(3)
        close(c)
        ended(sent[0], "replaced", "a2")
        until { sent.size == 2 }
        // The card shows a2 now: opened, it's the newest too.
        val d = open(id = "a2")
        assertEquals(drawing(3), d.heard.single().getString("json"))
        close(d)
        ended(sent[1], "failed", null, "unreachable")
        until { sent.size == 3 }
        assertEquals("a2", sent[2].getString("id"))
        assertEquals(drawing(3), source(sent[2]).readText())
    }

    @Test
    fun lockedWhileTheOneBeforeUploadsOnlyTheNewestIsOfferedInItsPlace() {
        val p = open()
        p.draw(1)
        close(p)
        open().draw(2)
        viewer.reset()
        ended(sent.single(), "replaced", "a2")
        val kept = files.kept.value.single()
        assertEquals(drawing(2), File(kept.path).readText())
        actions.retry(kept.path, 9000)
        assertEquals("a2", sent.last().getString("id"))
    }

    @Test
    fun openedBeforeTheStartsSweepItIsAsItWasDrawnAndNotOfferedBesides() {
        open().draw(1)
        start()
        val p = open()
        assertEquals(drawing(1), p.heard.single().getString("json"))
        actions.sweep(9000)
        assertTrue(files.kept.value.isEmpty())
        close(p)
        assertEquals(drawing(1), source(sent.single()).readText())
    }

    @Test
    fun signedOutNothingOfItStays() {
        val p = open()
        p.draw(1)
        close(p)
        val again = open()
        again.draw(2)
        viewer.reset()
        actions.forget()
        ended(sent.single(), "failed", null, "unreachable")
        assertTrue(files.kept.value.isEmpty())
        assertTrue(nothingOnThePhone())
        assertEquals(1, sent.size)
    }

    @Test
    fun signedOutWhileDrawingForACommentItsComposerHoldsNothing() {
        val p = new(CommentFiles.itemOf("task"))
        p.draw(1)
        // The composers are emptied before what the closed editor kept arrives.
        comments.forget()
        viewer.reset()
        assertTrue(comments.has("task"))
        actions.forget()
        assertFalse(comments.has("task"))
        assertTrue(nothingOnThePhone())
    }

    @Test
    fun whenThePageDoesntGiveItItStaysOpenOnceAndSaysSo() {
        val p = open()
        p.draw(1)
        p.say("changed")
        p.hangs = true
        viewer.leaveDrawing(p.v, 1000)
        assertEquals(Notice.DrawingNotSaved, runBlocking { withTimeout(10_000) { viewer.notices.first() } })
        assertEquals(p.v, viewer.shown.value)
        assertTrue(sent.isEmpty())
        // Again: with what it gave last.
        close(p)
        assertEquals(drawing(1), source(sent.single()).readText())
    }

    @Test
    fun aShareThePageDoesntAnswerIsntAnOldOne() {
        val p = open()
        p.draw(1)
        p.hangs = true
        viewer.share(p.v)
        assertTrue(runBlocking { withTimeout(10_000) { viewer.notices.first() } } is Notice.ShareFailed)
    }

    @Test
    fun lockedWhileItIsSharedNothingLeaves() {
        val p = open()
        p.draw(1)
        p.hangs = true
        viewer.share(p.v)
        until { p.heard.any { it.getString("t") == "ask" } }
        viewer.reset()
        p.hangs = false
        val n = p.heard.last { it.getString("t") == "ask" }.getInt("id")
        p.say("scene", "id" to n, "json" to drawing(2))
        until { "t1.plain" in discarded }
        assertNull(runBlocking { withTimeoutOrNull(200) { viewer.handOffs.first() } })
        assertEquals(drawing(0), opened.readText())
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
        assertEquals("a_b_c.excalidraw", AttachActions.drawingName("a\u0000b\nc.excalidraw"))
        assertTrue(AttachActions.drawingName("ü".repeat(300)).toByteArray().size < 255)
    }

    private fun new(item: String = "task"): Page {
        viewer.newDrawing(item, "Drawing.excalidraw")
        return Page(viewer.shown.value as Viewing.Drawing)
    }

    @Test
    fun aNewDrawingStartsEmptyAndIsAttachedOnceItCloses() {
        val p = new()
        assertTrue(p.heard.single().isNull("json"))
        p.draw(1)
        assertTrue(sent.isEmpty())
        p.now = drawing(2)
        close(p)
        val e = sent.single()
        assertEquals(listOf("attach", "task", "Drawing.excalidraw", AttachActions.DRAWING_TYPE), listOf("event", "item", "name", "kind").map(e::getString))
        assertEquals(drawing(2), source(e).readText())
    }

    @Test
    fun aNewDrawingWithNothingDrawnLeavesNothing() {
        close(new())
        assertTrue(sent.isEmpty())
        assertTrue(nothingOnThePhone())
    }

    @Test
    fun aNewDrawingIsOfferedOnItsCardWhenTheAppLocksOrEnds() {
        new().draw(1)
        viewer.reset()
        until { files.kept.value.isNotEmpty() }
        assertEquals("task", files.kept.value.single().item)

        start()
        actions.sweep(1000)
        val kept = files.kept.value.single()
        assertEquals("task" to drawing(1), kept.item to File(kept.path).readText())
        actions.retry(kept.path, 2000)
        assertEquals("attach", sent.single().getString("event"))
    }

    // @feature:tasks.add-card-picks
    @Test
    fun aNewTasksDrawingWaitsOnItsCard() {
        val key = cards.open("me")
        val p = new(key)
        p.draw(1)
        close(p)
        assertTrue(sent.isEmpty())
        val staged = cards.close(key, DraftFiles.Closed.ThrownAway)
        assertEquals(listOf("Drawing.excalidraw" to AttachActions.DRAWING_TYPE), staged.map { it.name to it.type })
        actions.attachStaged("t9", staged, 2000)
        assertEquals(listOf("attach", "t9"), listOf("event", "item").map(sent.single()::getString))
    }

    // @feature:tasks.add-card-picks
    @Test
    fun aNewTasksDrawingLockedMeanwhileStaysOnItsCard() {
        val key = cards.open("me")
        new(key).draw(1)
        viewer.reset()
        until { cards.ids(key).isNotEmpty() }
        assertTrue(files.kept.value.isEmpty())
    }

    // @feature:comments.add
    @Test
    fun aCommentsNewDrawingGoesWithItAndIsGoneFromThePhoneOnceWritten() {
        val p = new(CommentFiles.itemOf("task"))
        p.draw(1)
        close(p)
        assertTrue(sent.isEmpty())
        assertEquals(listOf("Drawing.excalidraw"), comments.pending.value.getValue("task").files.map { it.name })
        // Waiting there, it isn't one left from an earlier run.
        actions.sweep(1000)
        assertTrue(files.kept.value.isEmpty())

        assertTrue(comments.send("task", "", 2000))
        val e = sent.single()
        val file = e.getJSONArray("files").getJSONObject(0)
        assertEquals(drawing(1), source(file).readText())
        assertFalse(nothingOnThePhone())
        comments.note(FilesNote.Done("comment", "task", e.getString("transfer"), "c1", "commented", null, null, null, null, null))
        assertTrue(nothingOnThePhone())
    }

    // @feature:comments.add
    @Test
    fun aDrawingForACommentJustBeingSentIsOfferedOnItsTask() {
        comments.add("task", listOf(PickedFile("content://a/1", "a.txt", 1, "text/plain")))
        val p = new(CommentFiles.itemOf("task"))
        p.draw(1)
        assertTrue(comments.send("task", "", 2000))
        close(p)
        val kept = files.kept.value.single()
        assertEquals("task" to "Drawing.excalidraw", kept.item to kept.name)
        assertEquals(drawing(1), File(kept.path).readText())
    }

    // @feature:comments.add
    @Test
    fun aDrawingTakenOffAnUnsentCommentIsDeleted() {
        val p = new(CommentFiles.itemOf("task"))
        p.draw(1)
        close(p)
        comments.remove("task", comments.pending.value.getValue("task").files.single().uri)
        assertTrue(comments.pending.value.isEmpty())
        assertTrue(nothingOnThePhone())
    }

    // @feature:comments.add
    @Test
    fun anUnsentCommentsDrawingIsInItAgainAfterTheAppEnded() {
        val p = new(CommentFiles.itemOf("task"))
        p.draw(1)
        close(p)
        start()
        actions.sweep(1000)
        val file = comments.pending.value.getValue("task").files.single()
        assertEquals("Drawing.excalidraw", file.name)
        assertEquals(drawing(1), File(file.path!!).readText())
        assertTrue(files.kept.value.isEmpty())
    }

    @Test
    fun nothingOpensOverAShownFile() {
        val p = open()
        viewer.newDrawing("task", "Drawing.excalidraw")
        assertEquals(p.v, viewer.shown.value)
    }

    @Test
    fun aNewOneIsNamedPastThoseThere() {
        assertEquals("Drawing.excalidraw", AttachActions.freeDrawingName(emptyList(), "Drawing"))
        assertEquals("Drawing 2.excalidraw", AttachActions.freeDrawingName(listOf("drawing.excalidraw", "photo.jpg"), "Drawing"))
        assertEquals("Drawing 3.excalidraw", AttachActions.freeDrawingName(listOf("Drawing.excalidraw", "Drawing 2.excalidraw"), "Drawing"))
    }
}
