package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import android.net.Uri
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.AttachmentViewer
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.Notice
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.KeptFile
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.pictures.EditTab
import com.ensydo.nativeapp.pictures.Output
import com.ensydo.nativeapp.pictures.Picture
import com.ensydo.nativeapp.pictures.Pt
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

/** An edited picture's way: from the viewer into the editor, out as a new file in the old one's place, with Undo; a failed one kept. */
// @feature:attachments.edit-picture
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PictureEditedTest {
    private val dir = File(Files.createTempDirectory("transfers").toFile(), "taken")
    private val sent = mutableListOf<JSONObject>()
    private val hub = FilesHub()

    private fun actions(hub: FilesHub = this.hub) = AttachActions(
        androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver,
        hub,
        CoroutineScope(Dispatchers.Unconfined),
        TakenFiles(dir),
        { f -> Uri.fromFile(f) },
        io = Dispatchers.Unconfined,
    ) { e -> sent += e(); true }

    private fun ended(outcome: String, code: String? = null) {
        val e = sent.last()
        hub.note(FilesNote.Done("replace", e.getString("item"), e.getString("transfer"), "a2".takeIf { outcome == "replaced" }, outcome, code, null, null, null, null, old = "a1"))
    }

    private fun left() = dir.walk().filter { it.isFile && it.readText() == "edited" }.toList()

    private fun AttachActions.edited(comment: Boolean = false, name: String = "Photo.jpg", kind: String = "image/jpeg") =
        replace(if (comment) "c1" else "task", "a1", name, kind, "edited".toByteArray(), comment, 1000)

    @Test
    fun itGoesUpInTheOldOnesPlaceAndItsFileGoes() {
        actions().edited()
        val e = sent.single()
        assertEquals("files", e.getString("feature"))
        assertEquals("replace", e.getString("event"))
        assertEquals("task", e.getString("item"))
        assertEquals("a1", e.getString("id"))
        assertEquals("Photo.jpg", e.getString("name"))
        assertEquals("image/jpeg", e.getString("kind"))
        assertEquals(6L, e.getLong("size"))
        assertEquals(listOf(e.getString("transfer")), hub.uploads.value.map { it.transfer })
        assertEquals(1, left().size)
        ended("replaced")
        assertTrue(left().isEmpty())
        assertTrue(hub.uploads.value.isEmpty())
    }

    @Test
    fun failedItsKeptAndTryAgainReplacesStill() {
        val a = actions()
        a.edited(name = "Screenshot.png", kind = "image/png")
        ended("failed", "unreachable")
        val file = left().single()
        assertEquals(listOf(KeptFile(file.path, "task", "Screenshot.png", replaces = "a1")), hub.kept.value)
        a.retry(file.path, 2000)
        val again = sent.last()
        assertEquals("replace", again.getString("event"))
        assertEquals("a1", again.getString("id"))
        assertEquals("image/png", again.getString("kind"))
        // Its original was removed meanwhile: from now on it's a picture of its own.
        ended("failed", "not_found")
        a.retry(file.path, 3000)
        assertEquals("attach", sent.last().getString("event"))
    }

    @Test
    fun afterANewStartItsOfferedAsAPictureOfItsOwn() {
        actions().edited()
        val hub = FilesHub()
        actions(hub).sweep(System.currentTimeMillis())
        assertEquals(listOf("task" to null), hub.kept.value.map { it.item to it.replaces })
    }

    @Test
    fun aCommentsIsLetGoWhenItFails() {
        actions().edited(comment = true)
        assertEquals("c1", sent.single().getString("item"))
        ended("failed", "unreachable")
        assertTrue(left().isEmpty())
        assertTrue(hub.kept.value.isEmpty())
        // One left by a run that ended meanwhile goes at the next start.
        actions().edited(comment = true)
        val next = FilesHub()
        actions(next).sweep(System.currentTimeMillis() + 60_000)
        assertTrue(left().isEmpty())
        assertTrue(next.kept.value.isEmpty())
    }

    @Test
    fun aNameNoFileCanHaveStaysTheAttachments() {
        val name = "a/b " + "x".repeat(300) + ".jpg"
        actions().edited(name = name)
        assertEquals(name, sent.single().getString("name"))
        assertEquals("image/jpeg", sent.single().getString("kind"))
        ended("replaced")
        assertTrue(left().isEmpty())
    }

    @Test
    fun itsToastsUndoPutsTheOldOneBack() {
        val a = actions()
        val done = FilesNote.Done("replace", "task", "t", "a2", "replaced", null, null, null, null, null, old = "a1")
        val toast = a.replaced(done)!!
        assertEquals("pictureEdited", toast.kind)
        val e = AppViewModel.undoEvent(toast, 2000)
        assertEquals("putBack", e.getString("event"))
        assertEquals("task", e.getString("item"))
        assertEquals("a2", e.getString("id"))
        assertEquals("a1", e.getString("old"))
        assertNull(a.replaced(FilesNote.Done("replace", "task", "t", null, "failed", "unreachable", null, null, null, null, old = "a1")))
        assertNull(a.replaced(FilesNote.Done("putBack", "task", null, "a1", "restored", null, null, null, null, null, old = "a1")))
    }

    // The viewer: Edit, Save and what happens to the opened file.

    private val discarded = java.util.Collections.synchronizedList(mutableListOf<String>())
    private val work = CoroutineScope(Job() + Dispatchers.Default)
    private val picture = Picture(40, 20, 1, listOf(com.ensydo.nativeapp.pictures.Pixels(Bitmap.createBitmap(40, 20, Bitmap.Config.ARGB_8888), com.ensydo.nativeapp.pictures.Mat.Identity)))

    private fun viewer(load: (File) -> Picture? = { picture }) = AttachmentViewer(
        resolve = { File("/transfers", it) },
        discard = { discarded += it },
        transferName = { "t1" },
        send = { _, _, _ -> true },
        cancel = {},
        work = work,
        load = load,
    )

    private fun AttachmentViewer.showing(mime: String = "image/jpeg", editable: Boolean = true) = apply {
        open("task", CardAttachment("a1", "Holiday.jpg", "image", "media", "JPG", "mb", "2.4"), editable = editable)
        ended(FilesNote.Done("open", "task", "t1", "a1", "opened", null, "t1.plain", "Holiday.jpg", mime, 12))
    }

    private fun settled() = runBlocking { withTimeout(20_000) { work.coroutineContext[Job]!!.children.forEach { it.join() } } }

    @Test
    fun onlyPicturesItCanWriteAndOnesOwnAreEditable() {
        assertTrue(viewer().showing().let { it.canEdit(it.shown.value!!) })
        assertFalse(viewer().showing(mime = "image/gif").let { it.canEdit(it.shown.value!!) })
        assertFalse(viewer().showing(editable = false).let { it.canEdit(it.shown.value!!) })
    }

    @Test
    fun savedItsGivenOnAndTheOpenedFileGoesThen() {
        val v = viewer().showing()
        v.edit(v.shown.value!!)
        assertNull(v.shown.value)
        settled()
        val s = v.editing.value!!
        assertTrue(discarded.isEmpty())
        s.measured(100.0, 100.0)
        s.choose(EditTab.Draw)
        s.down(1, Pt(30.0, 50.0))
        s.move(1, Pt(70.0, 50.0))
        s.up(1)
        val out = mutableListOf<Output>()
        v.saveEdit(s) { o, bytes -> out += o; assertTrue(bytes.isNotEmpty()) }
        assertNull(v.editing.value)
        settled()
        assertEquals("image/jpeg", out.single().type)
        assertEquals("Holiday.jpg", out.single().name)
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    fun unchangedOrDiscardedNothingIsSaved() {
        val v = viewer().showing()
        v.edit(v.shown.value!!)
        settled()
        v.saveEdit(v.editing.value!!) { _, _ -> error("saved") }
        settled()
        assertNull(v.editing.value)
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    fun oneThatDoesntDecodeSaysSo() {
        val v = viewer(load = { null }).showing()
        v.edit(v.shown.value!!)
        assertEquals(Notice.CantEdit, runBlocking { withTimeout(20_000) { v.notices.first() } })
        settled()
        assertNull(v.editing.value)
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    fun signedOutNothingIsEditedOrSavedAnyMore() {
        val v = viewer().showing()
        v.edit(v.shown.value!!)
        settled()
        val s = v.editing.value!!
        v.reset()
        assertNull(v.editing.value)
        assertTrue(s.gone)
        assertTrue("t1.plain" in discarded)
        v.saveEdit(s) { _, _ -> error("saved") }
        settled()
    }
}
