package com.ensydo.nativeapp.ui

import android.net.Uri
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.capture.KeptShares
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.KeptFile
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.core.TakenFiles.Pending.Kind
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.settings.KeepAttach
import java.io.File
import java.io.IOException
import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A photo or scan is the only copy until its upload succeeds (F5Jo95EE): a failed upload, no
 * server and no core keep it, with Try again and Save on the card; and the camera's or the
 * scanner's result reaches the task it was started for after the app was made anew behind them.
 */
// @feature:attachments.camera-scan
class KeptPhotosTest : NotesComposeTest() {
    private val dir = File(Files.createTempDirectory("transfers").toFile(), "taken")
    private val sent = mutableListOf<JSONObject>()
    private var takes = true
    private var saves = mutableListOf<String>()

    /** The app's attach actions over [dir], as a new process makes them (all their file work at once, on the caller's thread). */
    private fun actions(hub: FilesHub = FilesHub(), ready: suspend () -> Unit = {}) = AttachActions(
        androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver,
        hub,
        CoroutineScope(Dispatchers.Unconfined),
        TakenFiles(dir),
        { f -> Uri.fromFile(f) },
        toDownloads = { f, name, _ -> saves += name; f.isFile },
        ready = ready,
        io = Dispatchers.Unconfined,
    ) { e -> if (takes) sent += e(); takes }

    private fun attached(hub: FilesHub, outcome: String, code: String? = null) {
        val attach = sent.last()
        hub.note(FilesNote.Done("attach", attach.getString("item"), attach.getString("transfer"), "a1".takeIf { outcome == "attached" }, outcome, code, null, null, null, null))
    }

    /** A photo the camera app wrote for [item]: its file. */
    private fun photo(a: AttachActions, item: String): File {
        val uri = runBlocking { a.expect(item, Kind.Photo, 1_793_282_700_000L) }
        assertNotNull(uri)
        return File(uri!!.path!!).apply { writeText("jpeg") }
    }

    @Test
    fun aFailedUploadKeepsThePhotoAndTryAgainUploadsItThenDeletesIt() {
        val hub = FilesHub()
        val a = actions(hub)
        val file = photo(a, "task-1")
        a.photoTaken(ok = true, now = 2)
        assertEquals("task-1", sent.single().getString("item"))
        attached(hub, "failed", "unreachable")
        assertTrue(file.exists())
        assertEquals(listOf(KeptFile(file.path, "task-1", file.name)), hub.kept.value)
        // Try again: a new upload of the same file, no longer offered while it runs.
        a.retry(file.path, now = 3)
        assertEquals(2, sent.size)
        assertEquals(Uri.fromFile(file).toString(), sent.last().getString("source"))
        assertEquals(emptyList<KeptFile>(), hub.kept.value)
        attached(hub, "attached")
        assertFalse(file.exists())
        assertFalse(file.parentFile!!.exists())
        assertEquals(emptyList<KeptFile>(), hub.kept.value)
    }

    // H1 of the review: a second tap on Try again while the first upload runs uploads nothing more.
    @Test
    fun tryAgainTwiceUploadsOnce() {
        val hub = FilesHub()
        val a = actions(hub)
        val file = photo(a, "task-1")
        a.photoTaken(ok = true, now = 2)
        attached(hub, "failed", "unreachable")
        a.retry(file.path, now = 3)
        a.retry(file.path, now = 4)
        assertEquals(2, sent.size)
        // Discarded while it uploads, then failed: no row for a file that's gone.
        hub.keep(KeptFile(file.path, "task-1", file.name))
        a.discard(file.path)
        assertFalse(file.exists())
        attached(hub, "failed", "unreachable")
        assertEquals(emptyList<KeptFile>(), hub.kept.value)
    }

    // @feature:import.google-keep
    @Test
    fun anImportsPicturesAreKeptFirstAndThenGoUpOneAtATime() {
        val hub = FilesHub()
        val a = actions(hub)
        val all = listOf("a.png", "gone.png", "b.jpg").mapIndexed { i, name -> KeepAttach("note-$i", "Keep/$name", name, "image/png", "2020-0${i + 1}-01T00:00:00.000Z") }
        val told = mutableListOf<Int>()
        var failed = -1
        CoroutineScope(Dispatchers.Unconfined).launch {
            failed = a.attachImported(all, { entry -> if ("gone" in entry) throw IOException("gone") else entry.byteInputStream() }) { told += it }
        }
        assertTrue("the start's sweep would take them for an earlier run's", sent.isEmpty() && told.isEmpty())
        a.sweep(now = 1)
        assertEquals(listOf(1, 2, 3), told)
        assertEquals(1, failed)
        // The first goes up with the note's date; the next waits for it.
        assertEquals("note-0", sent.single().getString("item"))
        assertEquals("2020-01-01T00:00:00.000Z", sent.single().getString("addedAt"))
        assertEquals("Keep/a.png".length, sent.single().getInt("size"))
        // One that fails stays on its card with Try again, and the rest go on.
        attached(hub, "failed", "unreachable")
        assertEquals(listOf("note-0"), hub.kept.value.map { it.item })
        assertEquals("note-2", sent.last().getString("item"))
        attached(hub, "attached")
        assertEquals(2, sent.size)
        assertEquals(1, hub.kept.value.size)
    }

    // @feature:import.google-keep
    @Test
    fun signingOutStopsAnImportsPictures() {
        val hub = FilesHub()
        val a = actions(hub).also { it.sweep(now = 1) }
        val all = listOf("a", "b", "c").map { KeepAttach("note-$it", "Keep/$it", it, "image/png", "2020-01-01T00:00:00.000Z") }
        val opened = mutableListOf<String>()
        // While the second is copied.
        val open = { entry: String ->
            opened += entry
            if (entry == "Keep/b") a.forget()
            entry.byteInputStream()
        }
        runBlocking { a.attachImported(all, open) {} }
        assertEquals(listOf("Keep/a", "Keep/b"), opened)
        assertFalse("nothing of it stays", a.unsent())
        assertTrue(sent.isEmpty())
    }

    /** What [a] keeps of an import of [names], all for one note; the start's sweep is done. Returns how many it couldn't keep. */
    private fun import(a: AttachActions, vararg names: String): Int {
        val all = names.mapIndexed { i, name -> KeepAttach("note", "Keep/$name", name, "image/webp", "2020-01-01T00:00:00.00${i}Z") }
        return runBlocking { a.attachImported(all, { it.byteInputStream() }) {} }
    }

    // @feature:import.google-keep
    @Test
    fun anImportsPicturesGoUpByThemselvesAfterASyncAsTheImportSaidThem() {
        val hub = FilesHub()
        val a = actions(hub).also { it.sweep(now = 1) }
        assertEquals(0, import(a, "a", "b"))
        attached(hub, "failed", "unreachable")
        attached(hub, "failed", "unreachable")
        assertEquals(2, hub.kept.value.count { it.imported })
        // One at a time, and no more once one fails.
        a.sendImported()
        a.sendImported()
        assertEquals(3, sent.size)
        attached(hub, "attached")
        assertEquals(4, sent.size)
        attached(hub, "failed", "unreachable")
        assertEquals(4, sent.size)
        // After a restart too: with its own time and type, and only once on its note.
        val next = FilesHub()
        actions(next).sweep(now = 5)
        val again = sent.last()
        assertEquals(5, sent.size)
        assertEquals("2020-01-01T00:00:00.001Z", again.getString("addedAt"))
        assertEquals("image/webp", again.getString("kind"))
        assertTrue(again.getBoolean("once"))
        // Refused: that needs a tap.
        attached(next, "failed", "quota")
        assertEquals(listOf(false), next.kept.value.map { it.imported })
    }

    // @feature:import.google-keep
    @Test
    fun aSecondImportLeavesOutThePicturesThatWaitHere() {
        val hub = FilesHub()
        val a = actions(hub).also { it.sweep(now = 1) }
        assertEquals(0, import(a, "a"))
        // While it goes up, and once that failed; the new one comes.
        assertEquals(0, import(a, "a", "b"))
        attached(hub, "failed", "unreachable")
        attached(hub, "failed", "unreachable")
        assertEquals(0, import(a, "a", "b"))
        assertEquals(listOf("a", "b"), sent.map { it.getString("name") })
        assertEquals(listOf("a", "b"), hub.kept.value.map { it.name })
    }

    // @feature:import.google-keep
    @Test
    fun anImportsPictureThatKeepsFailingWaitsForATap() {
        val hub = FilesHub()
        val a = actions(hub).also { it.sweep(now = 1) }
        import(a, "a")
        attached(hub, "failed", "unreachable")
        repeat(9) {
            val before = sent.size
            a.sendImported()
            if (sent.size > before) attached(hub, "failed", "unreachable")
        }
        assertEquals(1 + 5, sent.size)
        a.retry(hub.kept.value.single().path, now = 9)
        assertEquals("2020-01-01T00:00:00.000Z", sent.last().getString("addedAt"))
    }

    // @feature:capture.share-target
    // A kept share's files wait for the start's sweep, which would take them for an earlier run's.
    @Test
    fun aKeptSharesFilesAreAttachedOnceTheSweepIsDone() {
        val hub = FilesHub()
        val a = actions(hub)
        val here = Files.createTempDirectory("share").toFile()
        val copy = File(here, "0").apply { writeText("pdf") }
        var done = 0
        a.attachKept("task-1", listOf(KeptShares.KeptFile(copy, "scan.pdf"), KeptShares.KeptFile(File(here, "1"), "gone.pdf")), now = 1, gone = { false }) { done++ }
        assertTrue(sent.isEmpty() && copy.exists() && done == 0)
        a.sweep(now = 1)
        assertEquals("one already handed on is left out", "task-1", sent.single().getString("item"))
        assertEquals(1, done)
        assertFalse(copy.exists())
        assertEquals("not offered as one an earlier run left", emptyList<KeptFile>(), hub.kept.value)
    }

    // @feature:capture.share-target
    // Logged out while they wait, or while they're moved (it may have cleared the taken ones before): nothing stays of them.
    @Test
    fun aKeptSharesFilesLeaveNothingBehindAfterALogOut() {
        val here = Files.createTempDirectory("share").toFile()
        for (asked in listOf(0, 1)) {
            val a = actions(FilesHub())
            val copy = File(here, "$asked").apply { writeText("pdf") }
            var asks = 0
            a.attachKept("task-1", listOf(KeptShares.KeptFile(copy, "scan.pdf")), now = 1, gone = { asks++ >= asked }) { error("not ours") }
            a.sweep(now = 1)
            assertEquals("asked before and after", asked + 1, asks)
            assertEquals("moved only when still logged in", asked == 0, copy.exists())
            assertEquals(emptyList<JSONObject>(), sent)
            val hub = FilesHub()
            actions(hub).sweep(now = 2)
            assertEquals("nothing taken left", emptyList<KeptFile>(), hub.kept.value)
        }
    }

    // A capture's result after a new start waits for the unlock (writes go to the engine only then).
    @Test
    fun aResultAfterANewStartWaitsForTheUnlock() {
        val file = photo(actions(), "task-7")
        val unlocked = MutableStateFlow(false)
        actions(ready = { unlocked.first { it } }).photoTaken(ok = true, now = 2)
        assertEquals(emptyList<JSONObject>(), sent)
        unlocked.value = true
        assertEquals("task-7", sent.single().getString("item"))
        assertTrue(file.exists())
    }

    @Test
    fun offlineOrWithoutAServerThePhotoIsKept() {
        val hub = FilesHub()
        val a = actions(hub)
        // Offline, and a profile on this device only (no server: the upload can't reach one).
        val offline = photo(a, "task-1")
        a.photoTaken(ok = true, now = 2)
        attached(hub, "failed", "unreachable")
        // No core to take it at all.
        takes = false
        val noCore = photo(a, "task-2")
        a.photoTaken(ok = true, now = 3)
        assertTrue(offline.exists() && noCore.exists())
        assertEquals(listOf("task-1", "task-2"), hub.kept.value.map { it.item })
        // Save: a copy in Downloads, and the photo stays until it's uploaded.
        a.save(noCore.path)
        assertEquals(listOf(noCore.name), saves)
        assertEquals(true, hub.kept.value.last().saved)
        assertTrue(noCore.exists())
    }

    @Test
    fun theStartsSweepOffersUnfinishedPhotosAgain() {
        val before = actions()
        val file = photo(before, "task-1")
        before.photoTaken(ok = true, now = 2)
        file.parentFile!!.setLastModified(1_000)
        // A new start, days later: the photo is still there, on its task's card.
        val hub = FilesHub()
        actions(hub).sweep(now = System.currentTimeMillis())
        assertTrue(file.exists())
        assertEquals(listOf(KeptFile(file.path, "task-1", file.name)), hub.kept.value)
    }

    @Test
    fun signingOutDeletesTheKeptPhotosAndTheCaptureUnderWay() {
        val hub = FilesHub()
        val a = actions(hub)
        val kept = photo(a, "task-1")
        a.photoTaken(ok = true, now = 2)
        attached(hub, "failed", "unreachable")
        assertEquals(1, hub.kept.value.size)
        val underWay = photo(a, "task-2")
        a.forget()
        assertEquals(emptyList<KeptFile>(), hub.kept.value)
        assertFalse(kept.exists())
        assertFalse(underWay.exists())
        // A new start offers nothing of the signed-out account's.
        val next = FilesHub()
        actions(next).sweep(now = System.currentTimeMillis())
        assertEquals(emptyList<KeptFile>(), next.kept.value)
        assertNull(TakenFiles(dir).pending())
    }

    @Test
    fun theCamerasPhotoReachesItsTaskInANewProcess() {
        val file = photo(actions(), "task-7")
        // The process ended behind the camera app: a new one gets the result.
        actions().photoTaken(ok = true, now = 2)
        val attach = sent.single()
        assertEquals("task-7", attach.getString("item"))
        assertEquals(Uri.fromFile(file).toString(), attach.getString("source"))
        assertEquals(file.name, attach.getString("name"))
    }

    @Test
    fun theScannersDocumentReachesItsTaskInANewProcess() {
        runBlocking { actions().expect("task-8", Kind.Scan, 1) }
        val pdf = File(dir.parentFile, "scanner.pdf").apply { writeText("%PDF") }
        actions().scanned(Uri.fromFile(pdf), now = 1_793_282_700_000L)
        val attach = sent.single()
        assertEquals("task-8", attach.getString("item"))
        assertEquals("application/pdf", attach.getString("kind"))
    }

    @Test
    fun theKeptRowsTryAgainAndSave() {
        val kept = KeptFile("/x/Photo.jpg", "task", "Photo.jpg")
        val retried = mutableListOf<KeptFile>()
        val saved = mutableListOf<KeptFile>()
        val discarded = mutableListOf<KeptFile>()
        rule.setContent {
            EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
                CardAttachments(emptyList(), emptyList(), onOpen = null, onRemove = null, kept = listOf(kept), onRetry = { retried += it }, onSave = { saved += it }, onDiscard = { discarded += it })
            }
        }
        rule.onNodeWithTag("attachment-retry").performClick()
        rule.onNodeWithTag("attachment-save").performClick()
        assertEquals(listOf(kept), retried)
        assertEquals(listOf(kept), saved)
        // Discard asks first: Cancel keeps it, Discard deletes it.
        rule.onNodeWithTag("attachment-discard").performClick()
        rule.onNodeWithTag("attachment-discard-cancel").performClick()
        assertEquals(emptyList<KeptFile>(), discarded)
        rule.onNodeWithTag("attachment-discard").performClick()
        rule.onNodeWithTag("attachment-discard-confirm").performClick()
        assertEquals(listOf(kept), discarded)
    }
}
