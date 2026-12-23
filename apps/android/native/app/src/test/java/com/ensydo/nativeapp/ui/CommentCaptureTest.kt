package com.ensydo.nativeapp.ui

import android.net.Uri
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.CommentFiles
import com.ensydo.nativeapp.PickedFile
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.core.TakenFiles.Pending.Kind
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A photo or a scan from a comment's paperclip (comments.add, mRBdsDZS): it waits in the comment's
 * composer like a picked file and attaches to nothing on its own; it's deleted once the comment is
 * written or it's taken off, and one left from an earlier run is in the composer again.
 */
// @feature:comments.add
@RunWith(RobolectricTestRunner::class)
class CommentCaptureTest {
    private val dir = File(Files.createTempDirectory("transfers").toFile(), "taken")
    private val core = mutableListOf<JSONObject>()
    private val got = mutableListOf<Triple<String, List<PickedFile>, String?>>()
    private val hub = FilesHub()

    private fun actions() = AttachActions(
        androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver,
        hub,
        CoroutineScope(Dispatchers.Unconfined),
        TakenFiles(dir),
        { f -> Uri.fromFile(f) },
        io = Dispatchers.Unconfined,
        forComment = { task, files, problem -> got += Triple(task, files, problem) },
    ) { e -> core += e(); true }

    private val item = CommentFiles.itemOf("task-1")

    @Test
    fun aPhotoTakenForACommentWaitsInItsComposerUntilItsGone() {
        val a = actions()
        val uri = runBlocking { a.expect(item, Kind.Photo, 1_793_282_700_000L) }
        assertNotNull(uri)
        val file = File(TakenFiles(dir).pending()!!.path!!)
        file.writeText("jpeg")
        a.photoTaken(true, 2)
        val (task, files, problem) = got.single()
        assertEquals("task-1", task)
        assertEquals(null, problem)
        val photo = files.single()
        assertEquals(file.name, photo.name)
        assertTrue(photo.name.startsWith("Photo ") && photo.name.endsWith(".jpg"))
        assertEquals("image/jpeg", photo.kind)
        assertEquals(4L, photo.size)
        assertEquals(file.path, photo.path)
        // Nothing attached to the task, nothing kept on its card: it goes with the comment.
        assertTrue(core.isEmpty())
        assertTrue(hub.kept.value.isEmpty())
        assertTrue(file.isFile)
        // Sent with the comment (or taken off): the photo goes.
        a.discardTaken(files)
        assertFalse(file.exists())
    }

    @Test
    fun aScanForACommentWaitsInItsComposer() {
        val a = actions()
        assertNotNull(runBlocking { a.expect(item, Kind.Scan, 1) })
        val pdf = File(Files.createTempDirectory("scanner").toFile(), "scan.pdf").apply { writeText("%PDF") }
        a.scanned(Uri.fromFile(pdf), 1_793_282_700_000L)
        val (task, files) = got.single()
        assertEquals("task-1", task)
        val scan = files.single()
        assertTrue(scan.name.startsWith("Scan ") && scan.name.endsWith(".pdf"))
        assertEquals("application/pdf", scan.kind)
        assertNotNull(scan.path)
        assertTrue(core.isEmpty())
        // The scanner's own copy is ours now.
        assertFalse(pdf.exists())
    }

    @Test
    fun aCommentsPhotoLeftFromAnEarlierRunIsInItsComposerAgain() {
        val file = TakenFiles(dir).create("Photo 2026-12-23 10.00.jpg", item)!!.apply { writeText("jpeg") }
        actions().sweep(System.currentTimeMillis())
        val (task, files) = got.single()
        assertEquals("task-1", task)
        assertEquals(file.path, files.single().path)
        assertTrue(core.isEmpty())
        assertTrue(hub.kept.value.isEmpty())
    }

    @Test
    fun theCameraFailingForACommentIsSaidForItsComposer() {
        val a = actions()
        val ended = mutableListOf<FilesNote.Done>()
        val listen = CoroutineScope(Dispatchers.Unconfined).launch { hub.ended.collect { ended += it } }
        a.photoFileFailed(item)
        listen.cancel()
        assertEquals(listOf(item to FilesHub.CAMERA_FAILED), ended.map { it.item to it.code })
    }

    @Test
    fun picturesTakenOffOrSentWithTheCommentAreGone() {
        val gone = mutableListOf<List<PickedFile>>()
        val files = CommentFiles({ "t1" }, gone = { gone += it }) { true }
        val photo = PickedFile("content://app/photo", "Photo.jpg", 4, "image/jpeg", "/taken/t1/Photo.jpg")
        val other = PickedFile("content://picked/a", "a.pdf", 4, "application/pdf")
        files.add("task-1", listOf(photo, other))
        files.remove("task-1", photo.uri)
        assertEquals(listOf(listOf(photo)), gone)
        files.add("task-1", listOf(photo))
        assertTrue(files.send("task-1", "", 1))
        // Not while it's sending.
        files.remove("task-1", photo.uri)
        assertEquals(1, gone.size)
        files.note(FilesNote.Done("comment", null, "t1", "c9", "commented", null, null, null, null, null))
        assertEquals(listOf(listOf(photo), listOf(other, photo)), gone)
    }
}
