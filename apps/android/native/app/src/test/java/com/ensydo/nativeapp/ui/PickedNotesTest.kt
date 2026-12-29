package com.ensydo.nativeapp.ui

import android.app.Application
import android.net.Uri
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.CommentFiles
import com.ensydo.nativeapp.DraftFile
import com.ensydo.nativeapp.DraftFiles
import com.ensydo.nativeapp.FileLeave
import com.ensydo.nativeapp.KeptDrafts
import com.ensydo.nativeapp.PickedFile
import com.ensydo.nativeapp.PickedNote
import com.ensydo.nativeapp.PickedNotes
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.KeptFile
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.core.TakenFiles.Pending.Kind
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.shared.Vault
import java.io.File
import java.nio.file.Files
import javax.crypto.KeyGenerator
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.robolectric.Robolectric

/**
 * A picked file outlives the end of the app (NiD9toj7): ended while it goes up, or while it waits
 * in a comment's composer, the next start offers it again, until it's attached, refused or discarded.
 */
// @feature:attachments.add
class PickedNotesTest : NotesComposeTest() {
    private val here = Files.createTempDirectory("picked").toFile()
    private val file = File(here, PickedNotes.FILE)
    private val resolver = ApplicationProvider.getApplicationContext<Application>().contentResolver
    private val leave = FileLeave(resolver)
    private val sent = mutableListOf<JSONObject>()
    private var takes = true
    private val offer = Uri.parse("content://picked.test/offer")
    private val plan = Uri.parse("content://picked.test/plan")

    @Before
    fun setUp() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        Robolectric.buildContentProvider(CommentFilesTest.Picked::class.java).create("picked.test")
    }

    @After
    fun tearDown() {
        Vault.testKey = null
    }

    /** One run of the app: each has its own memory, all have the same disk. */
    private inner class Run(val scope: CoroutineScope = CoroutineScope(Dispatchers.Unconfined + Job()), ready: suspend () -> Unit = {}) {
        val hub = FilesHub()
        val notes = PickedNotes({ file }, leave)
        val drafts = DraftFiles()
        lateinit var actions: AttachActions
        val comments = CommentFiles(hub::transferName, gone = { actions.dropNotes(it) }) { e -> sent += e(); true }

        init {
            actions = AttachActions(
                resolver, hub, scope, TakenFiles(File(here, "taken")), { f -> Uri.fromFile(f) },
                drafts = drafts, ready = ready, io = Dispatchers.Unconfined, forComment = comments::add, forgetComments = comments::forget, notes = notes,
            ) { e -> if (takes) synchronized(sent) { sent += e() }; takes }
            runBlocking { actions.sweep(1).join() }
        }

        fun pick(item: String, vararg uris: Uri) {
            assertTrue(runBlocking { actions.expect(item, Kind.Files, 1) } != null)
            actions.picked(false, uris.toList(), 2)
        }

        /** The last attach's end. */
        fun ended(outcome: String, code: String? = null) {
            val attach = sent.last()
            hub.note(FilesNote.Done("attach", attach.getString("item"), attach.getString("transfer"), "a1".takeIf { outcome == "attached" }, outcome, code, null, null, null, null))
        }

        val offered get() = hub.kept.value.map { it.item to it.name }
    }

    /** An attach is sent from the IO threads. */
    private fun sentAre(n: Int) = await { synchronized(sent) { sent.size } == n }

    @Test
    fun endedWhileItGoesUpItsOfferedAgainUntilItsAttached() {
        Run().apply {
            pick("task-1", offer, plan)
            sentAre(2)
            assertEquals("not while it goes up", emptyList<Any>(), offered)
            // The plan is attached, then the app ends with the offer on its way.
            ended("attached")
        }
        assertEquals(listOf("offer.txt", "plan.txt"), sent.map { it.getString("name") })
        // Sealed: neither its name nor its place in the clear.
        file.readText().let { assertTrue(Vault.isSealed(it) && !it.contains("offer")) }
        Run().apply {
            assertEquals(listOf("task-1" to "offer.txt"), offered)
            assertTrue(actions.unsent())
            // Again without a network: still offered, now and at the next start.
            actions.retry(hub.kept.value.single().path, 3)
            assertEquals(offer.toString(), sent.last().getString("source"))
            assertEquals("one upload at a time", emptyList<Any>(), offered)
            ended("failed", "unreachable")
            assertEquals(listOf("task-1" to "offer.txt"), offered)
        }
        Run().apply {
            // Its task has another ID since it was moved to another list.
            actions.retry(hub.kept.value.single().path, 4, to = "task-2")
            assertEquals("task-2", sent.last().getString("item"))
            ended("attached")
            assertEquals(emptyList<Any>(), offered)
            assertFalse(actions.unsent())
        }
        assertEquals(emptyList<Any>(), Run().offered)
        assertFalse(file.exists())
    }

    @Test
    fun endedBehindTheLockItsOfferedAgain() {
        Run(ready = { CompletableDeferred<Unit>().await() }).pick("task-1", offer)
        assertEquals(0, sent.size)
        assertEquals(listOf("task-1" to "offer.txt"), Run().offered)
    }

    // Trying again wouldn't attach it, or nobody wants it: the card says why, and it isn't offered.
    @Test
    fun refusedCancelledOrDiscardedItIsntOfferedAgain() {
        for (code in listOf("cancelled", "too_large", "quota", "too_many_files", "no_access")) {
            Run().apply {
                val before = sent.size
                pick("task-1", offer)
                sentAre(before + 1)
                ended("failed", code)
                assertEquals(code, emptyList<Any>(), offered)
            }
            assertEquals(code, emptyList<Any>(), Run().offered)
        }
        // Can't be read now (its cloud is offline, the core closes): it isn't lost for that.
        Run().apply {
            val before = sent.size
            pick("task-1", offer)
            sentAre(before + 1)
            ended("failed", "file_io")
            assertEquals(listOf("task-1" to "offer.txt"), offered)
            actions.discard(hub.kept.value.single().path)
        }
        takes = false
        Run().apply {
            pick("task-1", offer)
            await { offered.isNotEmpty() }
        }
        Run().apply {
            actions.discard(hub.kept.value.single().path)
            assertEquals(emptyList<Any>(), offered)
        }
        assertEquals(emptyList<Any>(), Run().offered)
    }

    // The end reaches the app as it closes: what's attached isn't offered again.
    @Test
    fun attachedAsTheAppClosesItIsntOfferedAgain() {
        Run().apply {
            pick("task-1", offer)
            sentAre(1)
            scope.cancel()
            ended("attached")
        }
        await { !file.exists() }
    }

    // @feature:tasks.add-card-picks
    @Test
    fun aNewTasksFilesAreOfferedAgainOnIt() {
        Run().actions.attachStaged("task-3", listOf(DraftFile("d1", offer, "offer.txt", 5, "text/plain")), 2)
        assertEquals(1, sent.size)
        assertEquals(listOf("task-3" to "offer.txt"), Run().offered)
    }

    // @feature:comments.add
    @Test
    fun aCommentsFilesAreInItsComposerAgainUntilSentOrTakenOff() {
        Run().pick(CommentFiles.itemOf("task-1"), offer, plan)
        Run().apply {
            assertEquals("on the comment, not the card", emptyList<Any>(), offered)
            assertEquals(listOf("offer.txt", "plan.txt"), comments.pending.value.getValue("task-1").files.map { it.name })
            assertFalse("a move of the tasks doesn't wait for it", actions.unsent())
            comments.remove("task-1", offer.toString())
            // Sent, and the app ends before it's written.
            comments.send("task-1", "The plan", 3)
        }
        Run().apply {
            assertEquals(listOf("plan.txt"), comments.pending.value.getValue("task-1").files.map { it.name })
            comments.send("task-1", "The plan", 4)
            comments.note(FilesNote.Done("comment", "task-1", sent.last().getString("transfer"), null, "commented", null, null, null, null, null))
        }
        assertEquals(emptyMap<String, Any>(), Run().comments.pending.value)
        assertFalse(file.exists())
    }

    // The start's sweep brings one back while the person sends another already: it waits for the next start.
    // @feature:comments.add
    @Test
    fun oneBroughtBackWhileTheCommentIsSentIsntLost() {
        Run().pick(CommentFiles.itemOf("task-1"), offer)
        val note = PickedNotes({ file }, leave).left().single()
        Run().apply {
            comments.send("task-1", "The offer", 3)
            comments.add("task-1", listOf(PickedFile(note.uri, note.name, note.size, note.kind, note = note.id)))
        }
        assertEquals(listOf("offer.txt"), Run().comments.pending.value.getValue("task-1").files.map { it.name })
    }

    // Set aside for another account in the same process: it isn't shown this one's, and this one's are back with it.
    @Test
    fun setAsideTheNextAccountSeesNoneOfThem() {
        Run().pick("task-1", offer)
        Run().apply {
            pick(CommentFiles.itemOf("task-1"), plan)
            assertEquals(1, offered.size)
            actions.setAside()
            assertEquals(emptyList<Any>(), offered)
            assertEquals(emptyMap<String, Any>(), comments.pending.value)
        }
        assertEquals(listOf("task-1" to "offer.txt"), Run().offered)
    }

    @Test
    fun signedOutNothingOfThemIsLeft() {
        Run().apply {
            pick("task-1", offer)
            sentAre(1)
            actions.forget()
        }
        assertFalse(file.exists())
        assertEquals(emptyList<Any>(), Run().offered)
        assertEquals(emptySet<Uri>(), leave.held())
    }

    // The start gives back the leaves no new task's draft needs: not theirs.
    // @feature:tasks.draft-kept
    @Test
    fun theLeaveToReadThemIsKeptAsLong() {
        val old = Uri.parse("content://picked.test/old")
        leave.keep(old)
        PickedNotes({ file }, leave).add(listOf(PickedNote("task-1", offer.toString(), "offer.txt", 5, "text/plain")))
        fun start(needed: () -> Set<Uri>?) = KeptDrafts({ File(here, "draft") }, CoroutineScope(Dispatchers.Unconfined), Dispatchers.Unconfined, leave = leave, neededToo = needed).load()
        // Can't say which now: none is given back.
        start { null }
        assertEquals(setOf(old, offer), leave.held())
        start(PickedNotes({ file }, leave)::needed)
        assertEquals(setOf(offer), leave.held())
    }

    // The Keystore can't answer now: what's noted isn't taken for nothing and written over.
    @Test
    fun notesThatCantBeReadNowAreLeftAlone() {
        val note = PickedNote("task-1", offer.toString(), "offer.txt", 5, "text/plain")
        PickedNotes({ file }, leave).add(listOf(note))
        val key = Vault.testKey
        val before = file.readText()
        Vault.testKey = null
        PickedNotes({ file }, leave).apply {
            assertEquals(null, needed())
            assertTrue(anyForTask())
            add(listOf(note.copy(id = "other")))
            drop(listOf(note.id))
        }
        assertEquals(before, file.readText())
        Vault.testKey = key
        assertEquals(listOf(note), PickedNotes({ file }, leave).left())
        assertFalse(note.toString().contains("offer"))
    }

    @Test
    fun theCardOffersItWithoutSaveAndSaysTheFileStays() {
        val note = PickedNote("task-1", offer.toString(), "Offer.docx", 5, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
        val hub = FilesHub().apply { keep(KeptFile(note.id, "task-1", note.name, picked = note)) }
        var discarded = 0
        rule.setContent { EnsydoTheme { CardAttachments(emptyList(), emptyList(), onOpen = {}, onRemove = {}, kept = hub.kept.collectAsState().value, onRetry = {}, onSave = {}, onDiscard = { discarded++ }) } }
        rule.onNodeWithText("Offer.docx").assertIsDisplayed()
        rule.onNodeWithText("DOCX").assertExists()
        rule.onNodeWithText("Not uploaded yet.").assertIsDisplayed()
        rule.onNodeWithTag("attachment-retry").assertIsDisplayed()
        rule.onAllNodesWithTag("attachment-save").fetchSemanticsNodes().let { assertEquals(0, it.size) }
        rule.onNodeWithTag("attachment-discard").performClick()
        rule.onNodeWithText("It hasn't been uploaded, so it won't be attached. The file itself isn't deleted.").assertExists()
        assertEquals(0, discarded)
    }
}
