package com.ensydo.nativeapp.picture

import android.graphics.Bitmap
import android.net.Uri
import android.os.Looper
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.AttachmentViewer
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.DraftFile
import com.ensydo.nativeapp.DraftFiles
import com.ensydo.nativeapp.Viewing
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.core.UndoToast
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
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

/** A picture on a new task's card (the web's `editDraft`): opened from the card, edited in its place there, its Undo, and the original let go once the toast is. */
// @feature:attachments.edit-picture
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StagedEditTest {
    @get:Rule
    val dir = TemporaryFolder()

    private val files = FilesHub()
    private val scope = CoroutineScope(Dispatchers.Unconfined)
    private val drafts = DraftFiles()
    private lateinit var taken: TakenFiles
    private lateinit var actions: AttachActions
    private lateinit var viewer: AttachmentViewer
    private val discarded = mutableListOf<String>()
    private lateinit var key: String
    private val failed = mutableListOf<String>()

    private fun picture(name: String): DraftFile {
        val f = File(dir.root, name)
        f.outputStream().use { Bitmap.createBitmap(200, 100, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }
        return DraftFile(name.substringBefore('.'), Uri.fromFile(f), name, f.length(), "image/png")
    }

    @Before
    fun setUp() {
        taken = TakenFiles(File(dir.root, "taken"))
        actions = AttachActions(
            androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver,
            files,
            scope,
            taken,
            { f -> Uri.fromFile(f) },
            drafts = drafts,
            io = Dispatchers.Unconfined,
        ) { true }
        val transfers = dir.newFolder("transfers")
        viewer = AttachmentViewer(
            resolve = { File(transfers, it) },
            discard = { discarded += it; File(transfers, it).delete() },
            transferName = { "t1" },
            send = { _, _, _ -> error("a new task's file isn't the core's to open") },
            cancel = {},
            work = scope,
            pictures = { actions.pictures },
        )
        key = drafts.open("me")
        drafts.add(key, listOf(picture("d0.png"), picture("d1.png"), picture("d2.png")))
    }

    @After
    fun deliverTheEdits() = shadowOf(Looper.getMainLooper()).idle()

    private fun ids() = runBlocking { drafts.of(key).first().map { it.id } }

    /** Opens d1 from the card and waits for it, read on another thread. */
    private fun open(): Viewing.Image {
        viewer.openLocal(key, CardAttachment("d1", "d1.png", "image", "media", "PNG", "kb", "1"), "image/png", open = { drafts.file(key, "d1") != null }, failed = { failed += "d1" }) { to -> actions.readStaged(key, "d1", to) }
        val end = System.nanoTime() + 10_000_000_000L
        while (viewer.shown.value == null) {
            check(System.nanoTime() < end) { "not shown" }
            Thread.sleep(5)
        }
        return viewer.shown.value as Viewing.Image
    }

    private fun edit(v: Viewing.Image): PictureEdit {
        viewer.edit(v, 1080, 2340)
        val end = System.nanoTime() + 10_000_000_000L
        while (viewer.editing.value == null) {
            check(System.nanoTime() < end) { "no editor" }
            Thread.sleep(5)
        }
        return viewer.editing.value!!.edit
    }

    /** Opens d1, turns it and saves it: its toast. */
    private fun save(): UndoToast {
        edit(open()).rotate()
        val e = viewer.saveEdits()!!
        var toast: UndoToast? = null
        actions.editStaged(e.of, e.doc, e.done, e.draft) { toast = it }
        return toast!!
    }

    @Test
    fun aNewTasksPictureOpensFromItsCardWithRemoveAndEdit() {
        val v = open()
        assertEquals(key, v.item)
        assertEquals("d1", v.id)
        assertTrue(viewer.removable(v.id))
        assertTrue(viewer.editable(v))
        assertTrue(failed.isEmpty())
    }

    @Test
    fun theEditedPictureTakesItsOriginalsPlaceAndUndoPutsItBack() {
        val toast = save()
        assertEquals("pictureEdited", toast.kind)
        assertEquals(AttachActions.STAGED_EDIT, toast.call)
        val edited = ids()[1]
        assertEquals(listOf("d0", edited, "d2"), ids())
        assertNotEquals("d1", edited)
        // The edited one is the app's own copy, added with the task; not a replace of anything.
        val path = drafts.file(key, edited)!!.path!!
        assertNull(taken.replaces(File(path)))
        // The original's opened copy is held for the Undo.
        assertFalse("t1.plain" in discarded)
        actions.toastIs(toast)
        actions.undoStagedEdit(toast)
        val back = ids()[1]
        assertEquals(listOf("d0", back, "d2"), ids())
        assertNotEquals(edited, back)
        // As it was picked: its type too.
        assertEquals("image/png", drafts.file(key, back)!!.type)
        assertFalse(File(path).exists())
        assertTrue("t1.plain" in discarded)
    }

    @Test
    fun theOriginalIsLetGoOnceItsToastIs() {
        val toast = save()
        val edited = ids()[1]
        // What the view model does once it's put the toast up.
        actions.shown(toast)
        actions.toastIs(toast)
        assertFalse("t1.plain" in discarded)
        actions.toastIs(null)
        assertTrue("t1.plain" in discarded)
        // An Undo that comes after it changes nothing.
        actions.undoStagedEdit(toast)
        assertEquals(listOf("d0", edited, "d2"), ids())
    }

    @Test
    fun aLockInTheEditorKeepsTheEditBesideItsOriginal() {
        edit(open()).rotate()
        viewer.reset()
        // Never saved: the original stays, and the edited one is a file of its own on the card.
        assertEquals(listOf("d0", "d1", "d2"), ids().take(3))
        val edited = drafts.file(key, ids()[3])!!
        assertEquals(100, android.graphics.BitmapFactory.decodeFile(edited.path).width)
        assertTrue("t1.plain" in discarded)
    }

    @Test
    fun anEditOfACardThatIsGoneAfterARestartGetsATaskOfItsOwn() {
        edit(open()).rotate()
        val homeless = mutableListOf<Pair<String, List<DraftFile>>>()
        // A new run: no card is known.
        val next = AttachActions(
            androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver,
            FilesHub(),
            scope,
            TakenFiles(File(dir.root, "taken")),
            { f -> Uri.fromFile(f) },
            homeless = { account, files, _ -> homeless += account to files },
            io = Dispatchers.Unconfined,
        ) { true }
        next.sweep(9000)
        val (account, files) = homeless.single()
        assertEquals("me", account)
        assertEquals(100, android.graphics.BitmapFactory.decodeFile(files.single().path).width)
    }

    @Test
    fun aCardThatClosedMeanwhileKeepsWhatItHad() {
        edit(open()).rotate()
        val e = viewer.saveEdits()!!
        val gone = drafts.close(key, DraftFiles.Closed.ThrownAway)
        var toast: UndoToast? = null
        actions.editStaged(e.of, e.doc, e.done, e.draft) { toast = it }
        assertNull(toast)
        assertEquals(listOf("d0", "d1", "d2"), gone.map { it.id })
        assertTrue("t1.plain" in discarded)
        // No copy of it is left behind for a task of its own.
        assertTrue(File(dir.root, "taken").walk().none { it.isFile && it.name.endsWith(".png") })
    }

    @Test
    fun aFileThatCantBeReadSaysSo() {
        drafts.remove(key, "d1")
        viewer.openLocal(key, CardAttachment("d1", "d1.png", "image", "media", "PNG", "kb", "1"), "image/png", open = { drafts.file(key, "d1") != null }, failed = { failed += "d1" }) { to -> actions.readStaged(key, "d1", to) }
        val end = System.nanoTime() + 10_000_000_000L
        while (failed.isEmpty()) {
            check(System.nanoTime() < end) { "no failure" }
            Thread.sleep(5)
        }
        assertNull(viewer.shown.value)
        assertTrue(viewer.opening.value.isEmpty())
    }

    @Test
    fun anOriginalWhoseToastWasSkippedIsLetGoOnceAnotherIsUp() {
        val toast = save()
        // Another toast came before this one was seen: what the view model does then.
        actions.shown(toast)
        actions.toastIs(toast.copy(undo = toast.undo + 100, call = "files"))
        assertTrue("t1.plain" in discarded)
    }

    @Test
    fun aLockLetsTheOriginalGo() {
        val toast = save()
        actions.shown(toast)
        actions.letGoStagedEdits()
        assertTrue("t1.plain" in discarded)
        val edited = ids()[1]
        actions.undoStagedEdit(toast)
        assertEquals(listOf("d0", edited, "d2"), ids())
    }

    @Test
    fun anOpenWhoseCardClosedMeanwhileNeverPopsUp() {
        viewer.openLocal(key, CardAttachment("d1", "d1.png", "image", "media", "PNG", "kb", "1"), "image/png", open = { false }, failed = { failed += "d1" }) { to -> actions.readStaged(key, "d1", to) }
        val end = System.nanoTime() + 10_000_000_000L
        while (viewer.opening.value.isNotEmpty()) {
            check(System.nanoTime() < end) { "still opening" }
            Thread.sleep(5)
        }
        assertNull(viewer.shown.value)
        assertTrue("t1.plain" in discarded)
        assertTrue(failed.isEmpty())
    }

    @Test
    fun anEditSavedAcrossALockStaysWithoutAnUndo() {
        // Its writing waits here, so the lock comes while it's under way.
        val queued = ArrayDeque<Runnable>()
        val held = AttachActions(
            androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver,
            files,
            scope,
            taken,
            { f -> Uri.fromFile(f) },
            drafts = drafts,
            io = java.util.concurrent.Executor { queued.addLast(it) }.asCoroutineDispatcher(),
        ) { true }
        edit(open()).rotate()
        val e = viewer.saveEdits()!!
        var toast: UndoToast? = null
        held.editStaged(e.of, e.doc, e.done) { toast = it }
        held.letGoStagedEdits()
        while (queued.isNotEmpty()) queued.removeFirst().run()
        assertNull(toast)
        val edited = ids()[1]
        assertNotEquals("d1", edited)
        assertEquals(listOf("d0", edited, "d2"), ids())
        assertTrue("t1.plain" in discarded)
    }

    @Test
    fun removeInTheViewerTakesItOffTheCard() {
        // The view model's removeAttachment for a card's key is the card's ✕ (unstage).
        assertTrue(DraftFiles.isKey(key))
        actions.unstage(key, "d1")
        assertEquals(listOf("d0", "d2"), ids())
    }
}
