package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.click
import com.ensydo.nativeapp.testing.assertTapRoom
import androidx.compose.material3.Text
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.AttachmentViewer
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.notes.NotesComposeTest
import java.io.File
import kotlinx.coroutines.test.TestScope
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Removing an attachment: the row's and the viewer's Remove, the core's `remove` at once, its toast on the core's `removed`, and the Undo sending `restore`. */
// @feature:attachments.remove
class AttachmentRemoveTest : NotesComposeTest() {
    private val sent = mutableListOf<JSONObject>()
    private var takes = true
    private val actions = AttachActions(
        androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver,
        FilesHub(),
        TestScope(),
        com.ensydo.nativeapp.core.TakenFiles(java.io.File("build/tmp/taken")),
        { f -> android.net.Uri.fromFile(f) },
    ) { e -> if (takes) sent += e(); takes }

    private val photo = CardAttachment("a1", "Holiday.jpg", "image", "media", "JPG", "mb", "2.4")

    @Test
    fun theRowsRemoveCallsOnRemove() {
        val removed = mutableListOf<CardAttachment>()
        rule.setContent { EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) { CardAttachments(listOf(photo), emptyList(), onOpen = {}, onRemove = { removed += it }) } }
        rule.onNodeWithTag("attachment-remove").performClick()
        assertEquals(listOf(photo), removed)
    }

    @Test
    fun theViewersRemoveCallsOnRemove() {
        var removed = 0
        rule.setContent { EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) { ImageViewerContent("Holiday.jpg", Loaded.Failed, onClose = {}, actions = ViewerActions({}, {}, onRemove = { removed++ })) } }
        rule.onNodeWithTag("viewer-remove").performClick()
        assertEquals(1, removed)
    }

    private fun done(call: String, outcome: String, code: String? = null) =
        FilesNote.Done(call, "task", null, "a1", outcome, code, null, null, null, null)

    @Test
    fun removeSendsAtOnce() {
        assertTrue(actions.remove("task", "a1", 1000))
        assertEquals("remove", sent.single().getString("event"))
        assertEquals("a1", sent.single().getString("id"))
        takes = false
        assertFalse(actions.remove("task", "a1", 1000))
    }

    @Test
    fun theToastComesOnlyWithTheCoresRemoved() {
        val toast = actions.removed(done("remove", "removed"))!!
        assertEquals("files", toast.call)
        assertEquals("attachmentRemoved", toast.kind)
        assertEquals("task", toast.item)
        assertEquals("a1", toast.attachment)
        // A second removal is a new toast.
        assertNotEquals(toast, actions.removed(done("remove", "removed")))
        assertNull(actions.removed(done("remove", "failed", "not_found")))
        assertNull(actions.removed(done("restore", "restored")))
        assertNull(actions.removed(done("open", "opened")))
    }

    @Test
    fun itsUndoSendsRestoreNotABatchUndo() {
        val toast = actions.removed(done("remove", "removed"))!!
        val e = AppViewModel.undoEvent(toast, 2000)
        assertEquals("files", e.getString("feature"))
        assertEquals("restore", e.getString("event"))
        assertEquals("task", e.getString("item"))
        assertEquals("a1", e.getString("id"))
        assertEquals(2000L, e.getLong("now"))
        // A batch toast's Undo stays the batch's.
        val batch = AppViewModel.undoEvent(UndoToast(7, "done", 1), 2000)
        assertEquals("batch", batch.getString("feature"))
        assertEquals("undo", batch.getString("event"))
        assertEquals(7L, batch.getLong("undo"))
    }

    @Test
    fun removingAnOpeningAttachmentCancelsItsOpen() {
        val cancelled = mutableListOf<String>()
        val discarded = mutableListOf<String>()
        var n = 0
        val viewer = AttachmentViewer(
            resolve = { File("/transfers", it) },
            discard = { discarded += it },
            transferName = { "t${++n}" },
            send = { _, _, _ -> true },
            cancel = { cancelled += it },
            work = TestScope(),
        )
        viewer.open("task", photo)
        viewer.open("task", CardAttachment("a2", "Lease.pdf", "pdf", "page", "PDF", "kb", "312"))
        viewer.forget("a1")
        assertEquals(listOf("t1"), cancelled)
        assertEquals(listOf("a2"), viewer.opening.value.values.map { it.id })
        // Its file, if it arrives anyway, never shows.
        viewer.ended(FilesNote.Done("open", "task", "t1", "a1", "opened", null, "t1.plain", "Holiday.jpg", "image/jpeg", 12))
        assertNull(viewer.shown.value)
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    fun theToastSaysAttachmentRemoved() {
        val toast = actions.removed(done("remove", "removed"))!!
        rule.setContent { EnsydoTheme { Text(undoText(toast).orEmpty()) } }
        rule.onNodeWithText("Attachment removed").assertExists()
    }

    /** Files under each other: every ✕ has a finger's room and takes only its own file (NpTdkIHp). */
    @Test
    fun everyRowsRemoveHasAFingersRoom() {
        val files = listOf(photo, CardAttachment("a2", "Lease.pdf", "pdf", "page", "PDF", "kb", "312"), CardAttachment("a3", "Notes.zip", "file", "file", "ZIP", "kb", "12"))
        val removed = mutableListOf<CardAttachment>()
        rule.setContent { EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) { CardAttachments(files, emptyList(), onOpen = {}, onRemove = { removed += it }) } }
        val all = rule.onAllNodesWithTag("attachment-remove")
        assertTapRoom(all.fetchSemanticsNodes())
        all[0].performTouchInput { click(Offset(width / 2f, height - 2f)) }
        all[1].performTouchInput { click(Offset(width / 2f, 2f)) }
        assertEquals(files.take(2), removed)
    }
}
