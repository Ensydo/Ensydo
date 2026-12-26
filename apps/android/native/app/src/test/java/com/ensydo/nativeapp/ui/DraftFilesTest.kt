package com.ensydo.nativeapp.ui

import android.net.Uri
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.DraftFile
import com.ensydo.nativeapp.CardFiles
import com.ensydo.nativeapp.DraftFiles
import com.ensydo.nativeapp.FileLeave
import com.ensydo.nativeapp.KeptDraft
import com.ensydo.nativeapp.KeptDrafts
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.KeptFile
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.core.TakenFiles.Pending.Kind
import com.ensydo.nativeapp.notes.NotesComposeTest
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.Robolectric

/**
 * Files on a new task's card (Eg4Ckg3E): held until the task is added, then attached to it; thrown
 * away with the card; and never lost when the card goes without either (the app made anew behind
 * the camera).
 */
// @feature:tasks.add-card-picks
class DraftFilesTest : NotesComposeTest() {
    private val dir = File(Files.createTempDirectory("transfers").toFile(), "taken")
    private val sent = mutableListOf<JSONObject>()
    private val homeless = mutableListOf<List<DraftFile>>()
    private val accounts = mutableListOf<String>()

    /** The app's attach actions over [dir], as a new process makes them (their file work at once, on the caller's thread). */
    private fun actions(drafts: DraftFiles, hub: FilesHub = FilesHub()) = AttachActions(
        androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver,
        hub,
        CoroutineScope(Dispatchers.Unconfined),
        TakenFiles(dir),
        { f -> Uri.fromFile(f) },
        drafts = drafts,
        homeless = { account, files, _ -> homeless += files; accounts += account },
        io = Dispatchers.Unconfined,
    ) { e -> sent += e(); true }

    private fun on(drafts: DraftFiles, key: String) = runBlocking { drafts.of(key).first() }

    private fun photo(a: AttachActions, item: String): File =
        File(runBlocking { a.expect(item, Kind.Photo, 1_793_282_700_000L) }!!.path!!).apply { writeText("jpeg") }

    private fun added(task: String?) = DraftFiles.Closed.Adding(CompletableDeferred(task))

    private fun picked(id: String) = DraftFile(id, Uri.parse("content://picked/$id"), "$id.pdf", 7, "application/pdf")

    @Test
    fun aPhotoWaitsOnTheCardAndAttachesOnceItsTaskIsAdded() {
        val drafts = DraftFiles()
        val hub = FilesHub()
        val a = actions(drafts, hub)
        val key = drafts.open("u1")
        drafts.add(key, listOf(picked("first")))
        val file = photo(a, key)
        a.photoTaken(ok = true, now = 2)
        assertEquals(listOf("first.pdf", file.name), on(drafts, key).map { it.name })
        assertEquals(emptyList<JSONObject>(), sent)
        a.attachStaged("task-1", drafts.close(key, added("task-1")), now = 3)
        assertEquals(listOf("first.pdf", file.name), sent.map { it.getString("name") })
        assertEquals(listOf("task-1", "task-1"), sent.map { it.getString("item") })
        assertTrue(file.exists())
        // The process ends before the upload did: the next start offers it on the task's card.
        file.parentFile!!.setLastModified(1_000)
        val next = FilesHub()
        actions(DraftFiles(), next).sweep(now = System.currentTimeMillis())
        assertEquals(listOf(KeptFile(file.path, "task-1", file.name)), next.kept.value)
        assertEquals(emptyList<List<DraftFile>>(), homeless)
    }

    @Test
    fun takenOffOrThrownAwayAPhotoIsDeleted() {
        val drafts = DraftFiles()
        val a = actions(drafts)
        val key = drafts.open("u1")
        val off = photo(a, key)
        a.photoTaken(ok = true, now = 2)
        a.unstage(key, on(drafts, key).single().id)
        assertFalse(off.exists())
        assertEquals(emptyList<DraftFile>(), on(drafts, key))
        val thrown = photo(a, key)
        a.photoTaken(ok = true, now = 3)
        a.throwAway(key)
        // The card goes afterwards: nothing is left to keep.
        a.letGo(key, now = 4)
        assertFalse(thrown.exists())
        assertEquals(emptyList<List<DraftFile>>(), homeless)
    }

    @Test
    fun aCardThatGoesWithoutAddingLeavesItsFilesATaskOfTheirOwn() {
        val drafts = DraftFiles()
        val a = actions(drafts)
        val key = drafts.open("u1")
        drafts.add(key, listOf(picked("first"), picked("second")))
        a.letGo(key, now = 2)
        assertEquals(listOf("first", "second"), homeless.single().map { it.id })
        assertFalse(drafts.add(key, listOf(picked("late"))))
    }

    @Test
    fun aPhotoWhoseCardIsGoneInANewProcessGetsOneTaskOfItsOwn() {
        val before = DraftFiles()
        val file = photo(actions(before), before.open("u1"))
        val now = actions(DraftFiles())
        now.photoTaken(ok = true, now = 2)
        file.parentFile!!.setLastModified(1_000)
        now.sweep(now = System.currentTimeMillis())
        assertEquals(listOf(file.path), homeless.single().map { it.path })
        // In the account the card was opened in, whoever is signed in now.
        assertEquals(listOf("u1"), accounts)
        assertTrue(file.exists())
    }

    @Test
    fun theStartsSweepFindsThePhotosOfACardThatEndedWithTheProcess() {
        val before = DraftFiles()
        val a = actions(before)
        val key = before.open("u1")
        val files = List(2) { photo(a, key).also { _ -> a.photoTaken(ok = true, now = 2) } }
        files.forEach { it.parentFile!!.setLastModified(1_000) }
        val hub = FilesHub()
        actions(DraftFiles(), hub).sweep(now = System.currentTimeMillis())
        assertEquals(files.map { it.path }.toSet(), homeless.single().map { it.path }.toSet())
        assertEquals(emptyList<KeptFile>(), hub.kept.value)
    }

    // A slow camera or picker: the card has closed when its file comes.
    @Test
    fun aFileThatComesLateGoesWhereItsCardWent() {
        val drafts = DraftFiles()
        val a = actions(drafts)
        // ✓: to the task, though its add hasn't ended yet.
        val key = drafts.open("u1")
        val photo = photo(a, key)
        val task = CompletableDeferred<String?>()
        drafts.close(key, DraftFiles.Closed.Adding(task))
        a.photoTaken(ok = true, now = 2)
        assertEquals(emptyList<JSONObject>(), sent)
        task.complete("task-1")
        assertEquals("task-1", sent.single().getString("item"))
        assertTrue(photo.exists())
        // Esc: away with it.
        val thrown = drafts.open("u1")
        val away = photo(a, thrown)
        a.throwAway(thrown)
        a.photoTaken(ok = true, now = 3)
        assertFalse(away.exists())
        assertEquals(1, sent.size)
        assertEquals(emptyList<List<DraftFile>>(), homeless)
    }

    // The task's add failed and its draft was kept: a photo that was still on its way is kept with it (QbaTq6d6).
    @Test
    fun aFileThatComesLateForAFailedAddIsKeptWithItsDraft() {
        val drafts = DraftFiles()
        val a = actions(drafts)
        val key = drafts.open("u1")
        photo(a, key)
        val task = CompletableDeferred<String?>()
        drafts.close(key, DraftFiles.Closed.Adding(task))
        a.photoTaken(ok = true, now = 2)
        val kept = drafts.open("u1")
        drafts.keptAt(key, kept)
        task.complete(null)
        assertEquals(1, on(drafts, kept).size)
        assertEquals(emptyList<List<DraftFile>>(), homeless)
    }

    // The start's sweep runs while a task of this run is being added: its photo is that task's alone.
    @Test
    fun theSweepLeavesAPhotoWhoseTaskIsBeingAdded() {
        val drafts = DraftFiles()
        val hub = FilesHub()
        val a = actions(drafts, hub)
        val key = drafts.open("u1")
        photo(a, key)
        a.photoTaken(ok = true, now = 2)
        drafts.close(key, DraftFiles.Closed.Adding(CompletableDeferred()))
        a.sweep(now = System.currentTimeMillis())
        assertEquals(emptyList<List<DraftFile>>(), homeless)
        assertEquals(emptyList<KeptFile>(), hub.kept.value)
    }

    // Its card has closed, so a file that didn't attach is said in a toast.
    @Test
    fun aFileThatDidntAttachIsSaid() {
        val a = actions(DraftFiles())
        a.attachStaged("task-1", listOf(picked("offer")), now = 2)
        val transfer = sent.single().getString("transfer")
        fun end(t: String, code: String) = FilesNote.Done("attach", "task-1", t, null, "failed", code, null, null, null, null)
        assertNull(a.stagedFailed(end("another", "unreachable")))
        assertEquals("unreachable", a.stagedFailed(end(transfer, "unreachable"))?.code)
    }

    @Test
    fun signingOutThrowsAwayWhatStillComes() {
        val drafts = DraftFiles()
        val a = actions(drafts)
        val key = drafts.open("u1")
        drafts.add(key, listOf(picked("first")))
        drafts.forget()
        a.letGo(key, now = 2)
        assertEquals(emptyList<List<DraftFile>>(), homeless)
        assertEquals(DraftFiles.Closed.ThrownAway, drafts.closed(key))
        assertEquals("u1", DraftFiles.accountOf(key))
    }

    // Given up, a new task's files are kept with it: the next card has them, a photo still on its
    // way too, and they attach once that one's added.
    // @feature:tasks.draft-kept
    @Test
    fun givenUpItsFilesAreKeptForTheNextCard() {
        val drafts = DraftFiles()
        val a = actions(drafts)
        val store = KeptDrafts(null, CoroutineScope(Dispatchers.Unconfined), dropped = a::throwAway)
        fun card() = drafts.open("ada").let { KeptDraftCard(store, "inbox", null, files = CardFiles(it, drafts, a) { 5 }) to it }

        val (first, one) = card()
        drafts.add(one, listOf(picked("f1")))
        val late = photo(a, one)
        first.giveUp()
        assertTrue("files alone are kept", store.value.value!!.hasContent)

        val (second, two) = card()
        assertTrue(second.restore())
        assertEquals(listOf("f1"), on(drafts, two).map { it.id })
        assertTrue(second.restoredAs != null)
        a.photoTaken(ok = true, now = 6)
        assertEquals(listOf("f1", "taken"), on(drafts, two).map { if (it.path == late.path) "taken" else it.id })
        second.attached()
        assertNull("another file: no longer the restored one", second.restoredAs)

        drafts.close(two, added("task-9")).let { a.attachStaged("task-9", it, 7) }
        second.added()
        assertNull(store.value.value)
        assertEquals(2, sent.size)
        assertTrue(late.isFile)
        assertEquals(emptyList<List<DraftFile>>(), homeless)
    }

    // A picked file may still be read after a new start, so a kept draft is written with it; signing
    // out gives that back.
    // @feature:tasks.draft-kept
    @Test
    fun aPickedFileIsKeptForANewStartUntilSigningOut() {
        Robolectric.buildContentProvider(CommentFilesTest.Picked::class.java).create("picked.test")
        val leave = FileLeave(androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver)
        val drafts = DraftFiles()
        val a = actions(drafts)
        val key = drafts.open("ada")
        val offer = Uri.parse("content://picked.test/offer")
        a.attach(key, listOf(offer), now = 2)
        assertEquals(listOf(offer), drafts.lasting(key).map { it.uri })
        assertEquals(setOf(offer), leave.held())
        a.forget()
        assertEquals(emptySet<Uri>(), leave.held())
    }

    // Its chip's "start empty", or another draft kept in its place: its files go, a photo's from the phone too.
    // @feature:tasks.draft-kept
    @Test
    fun aDroppedDraftsFilesGo() {
        val drafts = DraftFiles()
        val a = actions(drafts)
        val store = KeptDrafts(null, CoroutineScope(Dispatchers.Unconfined), dropped = a::throwAway)
        fun card() = drafts.open("ada").let { KeptDraftCard(store, "inbox", null, files = CardFiles(it, drafts, a) { 5 }) to it }
        fun withPhoto(key: String) = photo(a, key).also { a.photoTaken(ok = true, now = 2) }

        val (first, one) = card()
        val emptied = withPhoto(one)
        first.giveUp()
        val (second, two) = card()
        second.restore()
        second.startEmpty()
        assertEquals(emptyList<DraftFile>(), on(drafts, two))
        assertFalse(emptied.exists())

        val replaced = withPhoto(two)
        second.giveUp()
        store.keep(KeptDraft("Speak wrote this"))
        assertFalse(replaced.exists())
        assertEquals(emptyList<List<DraftFile>>(), homeless)
    }

    // An empty card given up while the camera is still open: nothing's kept, so the photo gets a task of its own.
    // @feature:tasks.draft-kept
    @Test
    fun aPhotoAfterAnEmptyCardWentGetsATaskOfItsOwn() {
        val drafts = DraftFiles()
        val a = actions(drafts)
        val store = KeptDrafts(null, CoroutineScope(Dispatchers.Unconfined), dropped = a::throwAway)
        val key = drafts.open("ada")
        val late = photo(a, key)
        KeptDraftCard(store, "inbox", null, files = CardFiles(key, drafts, a) { 5 }).giveUp()
        a.photoTaken(ok = true, now = 6)
        assertEquals(listOf(late.path), homeless.single().map { it.path })
        assertEquals(listOf("ada"), accounts)
    }

    // The account can't be opened any more: the cards' files go, a kept draft's photo stays on the phone.
    // @feature:tasks.draft-kept
    @Test
    fun letGoAPhotoStaysOnThePhone() {
        val drafts = DraftFiles()
        val a = actions(drafts)
        val store = KeptDrafts(null, CoroutineScope(Dispatchers.Unconfined), dropped = a::throwAway)
        val key = drafts.open("ada")
        val kept = photo(a, key)
        a.photoTaken(ok = true, now = 2)
        KeptDraftCard(store, "inbox", null, files = CardFiles(key, drafts, a) { 5 }).giveUp()
        drafts.letGo()
        store.signedOut()
        assertTrue(kept.isFile)
        assertEquals(emptyList<DraftFile>(), on(drafts, key))
    }
}
