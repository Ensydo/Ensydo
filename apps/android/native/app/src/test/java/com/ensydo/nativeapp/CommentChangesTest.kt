package com.ensydo.nativeapp

import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.ui.CommentEdit
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A comment's edit, delete or Undo that failed says so, and nothing typed is lost. */
// @feature:comments.reply-edit-delete
@RunWith(RobolectricTestRunner::class)
class CommentChangesTest {
    private val changes = CommentChanges()
    private val deleted = UndoToast(undo = 0, kind = "commentDeleted", count = 1, call = "comments", restore = "c1", on = "t1")

    private fun failed(id: String, change: String, error: String) = changes.failed(CommentChange(id, change), error)

    @Test
    fun aDeleteThatFailedNeverReadsAsDeleted() {
        for ((error, kind) in listOf("comment_gone" to "commentGone", "storage: database or disk is full" to "notSavedFull", "storage" to "notSaved")) {
            val said = failed("c1", "delete", error)
            assertEquals(kind, said.toast.kind)
            assertEquals(true, said.toast.note)
            assertNull(said.edit)
        }
    }

    @Test
    fun anEditThatFailedIsOpenAgain() {
        changes.saving("c1", CommentEdit("oat milk", "milk", "t1"))
        changes.saving("c2", CommentEdit("bread", "rolls", "t1"))
        val said = failed("c1", "edit", "storage")
        assertEquals("notSaved", said.toast.kind)
        assertEquals(CommentEdit("oat milk", "milk", "t1", again = true), said.edit)
        // Another's isn't touched.
        assertEquals("bread", failed("c2", "edit", "comment_gone").edit?.body)
        // One failure, once.
        assertNull(failed("c1", "edit", "storage").edit)
    }

    @Test
    fun anUndoThatFailedStaysOffered() {
        changes.restoring(deleted)
        assertEquals(deleted, failed("c1", "restore", "storage").toast)
        // Nothing there to put back: that's said instead.
        changes.restoring(deleted)
        assertEquals("commentGone", failed("c1", "restore", "comment_gone").toast.kind)
    }

    @Test
    fun anEventTheCoreNeverGotNamesItsComment() {
        val event = { name: String -> JSONObject().put("feature", "comments").put("event", name).put("id", "c1") }
        assertEquals(CommentChange("c1", "edit"), CommentChange.of(event("edit")))
        assertNull(CommentChange.of(JSONObject().put("feature", "comments").put("event", "add").put("taskId", "t1")))
        assertNull(CommentChange.of(JSONObject().put("feature", "batch").put("event", "delete")))
    }
}
