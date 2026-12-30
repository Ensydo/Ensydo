package com.ensydo.nativeapp.picture

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Looper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.AttachmentViewer
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.Hand
import com.ensydo.nativeapp.HandOff
import com.ensydo.nativeapp.PictureFiles
import com.ensydo.nativeapp.Viewing
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.TakenFiles
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.GraphicsMode

/** An edited picture's way from the viewer to the core: attached first, the original removed only then, its Undo, and an upload that fails. */
// @feature:attachments.edit-picture
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SaveEditedTest {
    @get:Rule
    val dir = TemporaryFolder()

    private val sent = mutableListOf<JSONObject>()
    private var takes = true
    private val files = FilesHub()
    private val scope = CoroutineScope(Dispatchers.Unconfined)
    private lateinit var actions: AttachActions
    private lateinit var viewer: AttachmentViewer
    private val discarded = mutableListOf<String>()
    private lateinit var opened: File

    private fun setUpActions(io: kotlinx.coroutines.CoroutineDispatcher = Dispatchers.Unconfined) {
        actions = AttachActions(
            androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver,
            files,
            scope,
            TakenFiles(File(dir.root, "taken")),
            { f -> Uri.fromFile(f) },
            io = io,
        ) { e -> if (takes) sent += e(); takes }
    }

    @Before
    fun setUp() {
        setUpActions()
        val transfers = dir.newFolder("transfers")
        opened = File(transfers, "t1.plain")
        opened.outputStream().use { Bitmap.createBitmap(200, 100, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }
        viewer = AttachmentViewer(
            resolve = { File(transfers, it) },
            discard = { discarded += it },
            transferName = { "t1" },
            send = { _, _, _ -> true },
            cancel = {},
            work = scope,
            pictures = { actions.pictures },
        )
    }

    /**
     * The edits write Compose's state, which posts one message to the main looper; lost with this
     * test's end, no later test's screen in the same process would hear of a change again.
     */
    @After
    fun deliverTheEdits() = shadowOf(Looper.getMainLooper()).idle()

    private fun show(mime: String = "image/png", removable: Boolean = true): Viewing.Image {
        viewer.open("task", CardAttachment("a1", "Shot.png", "image", "media", "PNG", "kb", "1"), removable = removable)
        viewer.ended(FilesNote.Done("open", "task", "t1", "a1", "opened", null, "t1.plain", "Shot.png", mime, 12))
        return viewer.shown.value as Viewing.Image
    }

    /** Waits for the editor, whose picture is read on another thread. */
    private fun edit(v: Viewing.Image): PictureEdit {
        viewer.edit(v, 1080, 2340)
        val end = System.nanoTime() + 10_000_000_000L
        while (viewer.editing.value == null) {
            check(System.nanoTime() < end) { "no editor" }
            Thread.sleep(5)
        }
        return viewer.editing.value!!.edit
    }

    /** Turns the picture and saves it at [now]; its attach's event. */
    private fun save(now: Long = 1000): JSONObject {
        edit(show()).rotate()
        val e = viewer.saveEdits()!!
        actions.attachEdited(e.of, e.doc, now, e.done, e.draft)
        return sent.last()
    }

    private fun ended(attach: JSONObject, outcome: String, id: String?, code: String? = null): FilesNote.Done {
        val call = JSONObject().put("call", "replace").put("item", "task").put("id", attach.getString("id")).put("transfer", attach.getString("transfer"))
        val result = JSONObject().put("outcome", outcome).putOpt("id", id).putOpt("code", code)
        val e = FilesNote.parse(JSONObject().put("op", "done").put("call", call).put("result", result)) as FilesNote.Done
        files.note(e)
        return e
    }

    private fun removed(id: String, outcome: String = "removed") = actions.removed(FilesNote.Done("remove", "task", null, id, outcome, null, null, null, null, null))

    @Test
    fun theCopyIsAttachedAtTheOriginalsPlaceAndOnlyThenTheOriginalGoes() {
        val attach = save()
        assertEquals("replace", attach.getString("event"))
        assertEquals("a1", attach.getString("id"))
        assertEquals("Shot.png", attach.getString("name"))
        assertEquals("image/png", attach.getString("kind"))
        val copy = File(Uri.parse(attach.getString("source")).path!!)
        assertEquals(100, BitmapFactory.decodeFile(copy.path).width)
        // The viewer is closed, its file and the half-made one are gone, one placeholder is left.
        assertNull(viewer.shown.value)
        assertEquals(listOf("t1.plain"), discarded)
        assertEquals(listOf("t1.plain"), opened.parentFile!!.list()!!.toList())
        assertEquals(1, files.uploads.value.size)
        assertEquals(1, sent.size)

        val toast = actions.removed(ended(attach, "replaced", "a2"))!!
        assertFalse(copy.exists())
        assertTrue(files.uploads.value.isEmpty())
        assertEquals("pictureEdited", toast.kind)
        assertEquals("a1", toast.attachment)
        assertEquals("a2", toast.instead)
    }

    @Test
    fun itsUndoBringsTheOriginalBackAndTakesTheCopyOut() {
        val toast = actions.removed(ended(save(), "replaced", "a2"))!!
        val undo = AppViewModel.undoEvent(toast, 3000)
        assertEquals("putBack", undo.getString("event"))
        assertEquals("a1", undo.getString("old"))
        assertEquals("a2", undo.getString("id"))
        // Removing a file after that has its toast and Undo as before.
        val gone = removed("a1")!!
        assertEquals("attachmentRemoved", gone.kind)
        assertEquals("restore", AppViewModel.undoEvent(gone, 3000).getString("event"))
    }

    @Test
    fun whenItsUploadFailsTheOriginalStaysAndTryAgainStillReplacesIt() {
        val attach = save()
        ended(attach, "failed", null, "network")
        assertEquals(1, sent.size)
        val kept = files.kept.value.single()
        assertEquals("task", kept.item)
        actions.retry(kept.path, 5000)
        val again = sent.last()
        assertEquals("replace", again.getString("event"))
        assertEquals("a1", again.getString("id"))
        assertNotNull(actions.removed(ended(again, "replaced", "a3")))
        assertTrue(files.kept.value.isEmpty())
    }

    @Test
    fun afterARestartTryAgainStillReplacesTheOriginal() {
        ended(save(), "failed", null, "network")
        // A new run: nothing is known but what's on disk.
        files.kept.value.forEach { files.unkeep(it.path) }
        setUpActions()
        actions.sweep(9000)
        actions.retry(files.kept.value.single().path, 9000)
        assertEquals("replace", sent.last().getString("event"))
        assertEquals("a1", sent.last().getString("id"))
        assertEquals("image/png", sent.last().getString("kind"))
    }

    @Test
    fun whenTheOriginalCouldntBeRemovedNothingSaysItWas() {
        val attach = save()
        assertNull(actions.removed(ended(attach, "attached", "a2")))
        assertTrue(files.kept.value.isEmpty())
        assertTrue(files.uploads.value.isEmpty())
    }

    @Test
    fun anotherFileThatOpensLateDoesntTakeTheEditsAway() {
        val v = show()
        viewer.open("task", CardAttachment("p1", "Plan.pdf", "pdf", "row", "PDF", "MB", "9"))
        val edit = edit(v)
        edit.rotate()
        viewer.ended(FilesNote.Done("open", "task", "t1", "p1", "opened", null, "t2.plain", "Plan.pdf", "application/pdf", 12))
        assertEquals(v, viewer.shown.value)
        assertEquals(edit, viewer.editing.value?.edit)
        assertEquals(listOf("t2.plain"), discarded)
    }

    @Test
    fun withoutACoreTheCopyIsKept() {
        takes = false
        edit(show()).rotate()
        val e = viewer.saveEdits()!!
        actions.attachEdited(e.of, e.doc, 1000, e.done, e.draft)
        assertEquals(1, files.kept.value.size)
        assertTrue(files.uploads.value.isEmpty())
    }

    @Test
    fun aPictureThatCantBeWrittenLeavesTheOriginalAndSaysSo() {
        edit(show()).rotate()
        val e = viewer.saveEdits()!!
        File(e.draft.folder!!, ".original").writeText("gone")
        actions.attachEdited(e.of, e.doc, 1000, e.done, e.draft)
        assertTrue(sent.isEmpty())
        assertTrue(files.uploads.value.isEmpty())
        assertTrue(files.kept.value.isEmpty())
        assertEquals(listOf("t1.plain"), discarded)
        assertTrue(taken().isEmpty())
    }

    @Test
    fun savingWithoutEditsShowsThePictureAgain() {
        val v = show()
        edit(v)
        assertNull(viewer.saveEdits())
        assertNull(viewer.editing.value)
        assertEquals(v, viewer.shown.value)
        assertTrue(discarded.isEmpty())
    }

    private fun taken() = File(dir.root, "taken").listFiles().orEmpty().toList()

    /** A new run of the app: nothing is known but what's on disk, and the opened file is gone. */
    private fun restart(at: Long = 9000) {
        files.kept.value.forEach { files.unkeep(it.path) }
        opened.delete()
        setUpActions()
        actions.sweep(at)
    }

    /** What's offered on the card, as a picture. */
    private fun offered(): Bitmap = files.kept.value.single().let { assertEquals("task", it.item); BitmapFactory.decodeFile(it.path) }

    private fun PictureEdit.stroke() {
        canvas(224.0, 124.0, 1.0)
        draw(DrawTool.Pen)
        down(1, Pt(32.0, 62.0))
        move(1, Pt(192.0, 62.0))
        up(1)
    }

    @Test
    fun whatWasDrawnIsOfferedWhenTheAppEndsInTheEditor() {
        edit(show()).stroke()
        restart()
        val picture = offered()
        assertEquals(PictureEdit.COLORS.first(), picture.getPixel(100, 50))
        // Nothing goes up by itself; Try again puts it in the original's place.
        assertTrue(sent.isEmpty())
        actions.retry(files.kept.value.single().path, 9500)
        assertEquals("replace", sent.single().getString("event"))
        assertEquals("a1", sent.single().getString("id"))
        assertEquals("image/png", sent.single().getString("kind"))
        ended(sent.single(), "replaced", "a2")
        assertTrue(taken().isEmpty())
    }

    @Test
    fun editsLeftForDaysAreStillThere() {
        edit(show()).stroke()
        taken().single().setLastModified(1000)
        restart(at = 10 * 24 * 60 * 60 * 1000L)
        offered()
    }

    @Test
    fun whatWasUndoneOrDiscardedIsntOffered() {
        val edit = edit(show())
        edit.rotate()
        edit.undo()
        assertTrue(taken().isEmpty())
        edit.redo()
        assertEquals(1, taken().size)
        viewer.leaveEditor()
        assertTrue(taken().isEmpty())
        restart()
        assertTrue(files.kept.value.isEmpty())
    }

    @Test
    fun aSaveTheAppEndedInIsOfferedAtTheNextStart() {
        // The app ends before the edited picture is written: the edits' folder is all there is.
        edit(show()).rotate()
        val e = viewer.saveEdits()!!
        assertNotNull(e.draft.folder)
        restart()
        assertEquals(100, offered().width)
        assertEquals(1, taken().size)
    }

    @Test
    fun aPictureTheStartEndedInWaitsForTheNextOne() {
        edit(show()).rotate()
        File(taken().single(), ".trying").createNewFile()
        restart()
        assertTrue(files.kept.value.isEmpty())
        assertTrue(actions.unsent())
        restart()
        offered()
    }

    @Test
    fun aLockInTheEditorOffersTheEdits() {
        edit(show()).stroke()
        viewer.reset()
        assertEquals(PictureEdit.COLORS.first(), offered().getPixel(100, 50))
        assertEquals("t1.plain", discarded.distinct().single())
        assertTrue(sent.isEmpty())
    }

    @Test
    fun aLockInTheEditorWithoutEditsOffersNothing() {
        edit(show())
        viewer.reset()
        assertTrue(files.kept.value.isEmpty())
        assertTrue(taken().isEmpty())
    }

    @Test
    fun removingTheAttachmentTakesItsEditsAlong() {
        edit(show()).rotate()
        viewer.forget("a1")
        assertTrue(taken().isEmpty())
        assertTrue(files.kept.value.isEmpty())
    }

    @Test
    fun signingOutTakesTheEditsAlong() {
        edit(show()).rotate()
        viewer.reset()
        actions.forget()
        assertTrue(taken().isEmpty())
        assertTrue(files.kept.value.isEmpty())
    }

    @Test
    fun theEditorsPictureIsntOfferedByAStartThatIsStillRunning() {
        val edit = edit(show())
        edit.rotate()
        actions.sweep(9000)
        assertTrue(files.kept.value.isEmpty())
        val e = viewer.saveEdits()!!
        actions.attachEdited(e.of, e.doc, 1000, e.done, e.draft)
        assertEquals("replace", sent.single().getString("event"))
    }

    @Test
    fun aLockWaitsWithASharedPicturesFileUntilItsEditsAreKept() {
        val queue = java.util.concurrent.LinkedBlockingQueue<Runnable>()
        setUpActions(object : kotlinx.coroutines.CoroutineDispatcher() {
            override fun dispatch(context: kotlin.coroutines.CoroutineContext, block: Runnable) { queue.add(block) }
        })
        val v = show()
        viewer.handedOff(HandOff(v.item, v.plain, v.file, v.name, v.mime, Hand.Share, chosen = true))
        edit(v).stroke()
        viewer.reset()
        assertTrue(discarded.isEmpty())
        while (true) (queue.poll() ?: break).run()
        assertEquals(PictureEdit.COLORS.first(), offered().getPixel(100, 50))
        assertEquals(setOf("t1.plain"), discarded.toSet())
    }

    @Test
    fun aVeryLongNameIsShortened() {
        viewer.open("task", CardAttachment("a1", "x", "image", "media", "PNG", "kb", "1"))
        viewer.ended(FilesNote.Done("open", "task", "t1", "a1", "opened", null, "t1.plain", "x".repeat(300) + ".png", "image/png", 12))
        edit(viewer.shown.value as Viewing.Image).rotate()
        restart()
        val name = File(files.kept.value.single().path).name
        assertEquals("x".repeat(196) + ".png", name)
        // By its bytes, not its letters.
        assertEquals("\u5199".repeat(65) + ".png", AttachActions.short("\u5199".repeat(120) + ".png"))
        // And no emoji is cut in half: such a name can't be written at all.
        val pen = "\uD83D\uDD8A"
        assertEquals(pen.repeat(48) + ".jpeg", AttachActions.short(pen.repeat(90) + ".jpeg"))
        assertEquals("a" + pen.repeat(49) + ".excalidraw", AttachActions.drawingName("a" + pen.repeat(90)))
    }

    @Test
    fun theEditsReadBackAsTheyWere() {
        val edit = PictureEdit(200, 100).apply { stroke(); draw(DrawTool.Blur); down(1, Pt(20.0, 20.0)); move(1, Pt(90.0, 90.0)); up(1); rotate(); lock(1.0) }
        val out = PictureFiles.Out("Shot 1.jpg", "image/jpeg")
        val (name, doc) = PictureFiles.read(PictureFiles.json(out, edit.doc))
        assertEquals(out, name)
        assertEquals(edit.doc.copy(marks = emptyList()), doc.copy(marks = emptyList()))
        fun List<Mark>.said() = map { listOf(it.tool, it.color, it.size, it.pts) }
        assertEquals(edit.doc.marks.said(), doc.marks.said())
        assertEquals(2, doc.marks.size)
    }

    @Test
    fun closingTheViewerClosesTheEditor() {
        edit(show()).rotate()
        viewer.close()
        assertNull(viewer.editing.value)
        assertNull(viewer.saveEdits())
        assertEquals(setOf("t1.plain"), discarded.toSet())
    }

    @Test
    fun onlyPicturesTheEditorSavesOnATaskCanBeEdited() {
        assertTrue(viewer.editable(show()))
        assertFalse(viewer.editable(show("image/gif")))
        assertFalse(viewer.editable(show("image/heic")))
        assertFalse(viewer.editable(show(removable = false)))
        assertNotNull(edit(show("image/jpeg")))
    }

    // @feature:comments.add
    /** A picture on the user's own comment (the web's `onedit`): edited in place on the comment, with Undo, and kept on failure. */
    @Test
    fun aPictureOnOnesOwnCommentIsEditedInPlace() {
        viewer.open("c2", CardAttachment("a1", "Shot.png", "image", "media", "PNG", "kb", "1"), removable = false, editable = true)
        viewer.ended(FilesNote.Done("open", "c2", "t1", "a1", "opened", null, "t1.plain", "Shot.png", "image/png", 12))
        val v = viewer.shown.value as Viewing.Image
        assertTrue(viewer.editable(v))
        edit(v).rotate()
        val e = viewer.saveEdits()!!
        actions.attachEdited(e.of, e.doc, 1000, e.done, e.draft)
        val attach = sent.last()
        assertEquals("replace", attach.getString("event"))
        assertEquals("c2", attach.getString("item"))
        assertEquals("a1", attach.getString("id"))
        assertEquals("c2", files.uploads.value.single().item)
        // A failed upload keeps the copy for the comment; Try again replaces the comment's picture.
        val call = JSONObject().put("call", "replace").put("item", "c2").put("id", "a1").put("transfer", attach.getString("transfer"))
        files.note(FilesNote.parse(JSONObject().put("op", "done").put("call", call).put("result", JSONObject().put("outcome", "failed").put("code", "network"))) as FilesNote.Done)
        val kept = files.kept.value.single()
        assertEquals("c2", kept.item)
        actions.retry(kept.path, 5000)
        val again = sent.last()
        assertEquals("c2", again.getString("item"))
        val done = JSONObject().put("call", "replace").put("item", "c2").put("id", "a1").put("transfer", again.getString("transfer"))
        val end = FilesNote.parse(JSONObject().put("op", "done").put("call", done).put("result", JSONObject().put("outcome", "replaced").put("id", "a3"))) as FilesNote.Done
        files.note(end)
        val toast = actions.removed(end)!!
        assertEquals("pictureEdited", toast.kind)
        val undo = AppViewModel.undoEvent(toast, 6000)
        assertEquals("putBack", undo.getString("event"))
        assertEquals("c2", undo.getString("item"))
        assertEquals("a1", undo.getString("old"))
        assertEquals("a3", undo.getString("id"))
        assertTrue(files.kept.value.isEmpty())
    }

    @Test
    fun pagingThroughOnesOwnCommentsPicturesKeepsThemEditable() {
        val a = CardAttachment("a1", "Shot.png", "image", "media", "PNG", "kb", "1")
        val b = CardAttachment("a2", "Map.png", "image", "media", "PNG", "kb", "1")
        viewer.open("c2", a, removable = false, among = listOf(a, b), editable = true)
        viewer.ended(FilesNote.Done("open", "c2", "t1", "a1", "opened", null, "t1.plain", "Shot.png", "image/png", 12))
        viewer.page(viewer.shown.value!!, 1)
        viewer.ended(FilesNote.Done("open", "c2", "t1", "a2", "opened", null, "t1.plain", "Map.png", "image/png", 12))
        val next = viewer.shown.value as Viewing.Image
        assertEquals("a2", next.id)
        assertTrue(viewer.editable(next))
        assertFalse(viewer.removable(next.id))
    }
}
