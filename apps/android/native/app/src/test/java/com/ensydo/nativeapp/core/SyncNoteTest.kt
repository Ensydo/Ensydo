package com.ensydo.nativeapp.core

import com.ensydo.nativeapp.CommentChange
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A sync notification's `done` (the core's `SyncOp::Done`) as the app reads it; org.json is Robolectric's. */
@RunWith(RobolectricTestRunner::class)
class SyncNoteTest {
    private fun read(json: String) = syncNote(JSONObject(json))

    // A list's Export ends with its file, as the core serializes it (crates/ensydo-core/tests/lists.rs): name and text as they are.
    // @feature:lists.export
    @Test
    fun anExportCarriesItsFile() {
        val text = "\uFEFFTitle,Notes\r\n\"Buy milk\",\"\"\r\n"
        val done = JSONObject().put("op", "done").put(
            "call",
            JSONObject().put("call", "lists").put("made", JSONObject.NULL).put("added", JSONObject.NULL).put("ids", org.json.JSONArray())
                .put("undo", JSONObject.NULL).put("undid", JSONObject.NULL).put("export", "csv")
                .put("exported", JSONObject().put("kind", "csv").put("name", "Work-2026-12-16.csv").put("text", text)),
        ).put("error", JSONObject.NULL)
        assertEquals(SyncNote.Exported("csv", "Work-2026-12-16.csv", text), read(done.toString()))
    }

    // A Stop sharing that failed names its list (the core's `unshare`), with the core's code, as the app's driver reads it too.
    // @feature:areas.share-confirm
    @Test
    fun aFailedStopSharingIsKnownAsItsList() {
        val json = """{"op":"done","call":{"call":"lists","unshare":"l1","ids":["l1"]},"error":"still_in_lists"}"""
        assertEquals(SyncNote.UnshareFailed("l1", "still_in_lists"), read(json))
        assertEquals(SyncNote.UnshareFailed("l1", "still_in_lists"), syncNote(JSONObject(json)))
        // One that went through is any lists call's end.
        assertEquals(SyncNote.Ended("lists"), read("""{"op":"done","call":{"call":"lists","unshare":"l1","ids":["l1"]},"error":null}"""))
    }

    // One that failed has no file but still names the export (the core's `export`): the web's warning.
    // @feature:lists.export
    @Test
    fun aFailedExportIsKnownAsTheExports() {
        val note = read("""{"op":"done","call":{"call":"lists","export":"json","ids":[]},"error":"No list l9"}""")
        assertEquals(SyncNote.ExportFailed, note)
    }

    // Another lists call that failed isn't an export's: no export warning for it.
    // @feature:lists.export
    @Test
    fun anotherListsFailureIsNotTheExports() {
        val note = read("""{"op":"done","call":{"call":"lists","ids":[]},"error":"No list l9"}""")
        assertEquals(SyncNote.Failed("lists", "No list l9"), note)
    }

    // The other lists ends read as before: an export field that's null is none.
    @Test
    fun aCreateStillOpensItsList() {
        assertEquals(SyncNote.ListsDone("l2"), read("""{"op":"done","call":{"call":"lists","made":"l2","exported":null,"ids":["l2"],"undo":null,"undid":null},"error":null}"""))
    }

    // An add's end carries the new task's id: a new task's card closes into its row (Xy5okTUc).
    @Test
    fun anAddCarriesTheNewTasksId() {
        assertEquals(SyncNote.Added("n1"), read("""{"op":"done","call":{"call":"add","id":"n1"},"error":null}"""))
        assertEquals(SyncNote.WriteDone, read("""{"op":"done","call":{"call":"add","id":null},"error":null}"""))
    }

    // One parser for what the app runs and what's tested: a status's limit code and a routine category's end read here too.
    @Test
    fun aStatusCarriesItsCodeAndARoutineCategoryGoesToTheRoutines() {
        assertEquals(SyncNote.Status("idle", null, "storage_full"), read("""{"op":"status","status":"idle","code":"storage_full"}"""))
        val c = read("""{"op":"done","call":{"call":"routineCategory","ids":[]},"error":null}""")
        assertEquals(true, c is SyncNote.Checkin)
    }

    // A Delete forever's end names its records (the core's batch `ids`), so the Trash knows its own reply.
    // @feature:history.trash
    @Test
    fun aBatchEndNamesItsRecords() {
        assertEquals(
            SyncNote.Failed("batch", "offline", ids = listOf("t1")),
            read("""{"op":"done","call":{"call":"batch","ids":["t1"]},"error":"offline"}"""),
        )
        assertEquals(SyncNote.Ended("batch", ids = listOf("l1", "t1")), read("""{"op":"done","call":{"call":"batch","ids":["l1","t1"]},"error":null}"""))
        // A comment's edit, delete or Undo that failed says which it was.
        // @feature:comments.reply-edit-delete
        assertEquals(
            SyncNote.Failed("comment", "comment_gone", comment = CommentChange("c1", "delete")),
            read("""{"op":"done","call":{"call":"comment","id":"c1","change":"delete"},"error":"comment_gone"}"""),
        )
        // Another call's end names none.
        assertEquals(SyncNote.Failed("lists", "No list l9"), read("""{"op":"done","call":{"call":"lists","ids":["l9"]},"error":"No list l9"}"""))
    }
}
