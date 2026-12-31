package com.ensydo.nativeapp

import com.ensydo.nativeapp.core.SyncNote
import com.ensydo.nativeapp.core.syncNote
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** An edit a full device didn't take says so (zrVb0iBW). */
@RunWith(RobolectricTestRunner::class)
class FullDeviceTest {
    private fun told(call: String, error: String): Boolean {
        val done = JSONObject("""{"op":"done","call":$call}""").put("error", error)
        val note = syncNote(done) as SyncNote.Failed
        return editDidNotFit(note.call, note.error)
    }

    @Test
    fun anEditThatDidNotFitIsTold() {
        val full = "storage: database or disk is full"
        assertEquals(true, told("""{"call":"write","id":"t1"}""", full))
        assertEquals(true, told("""{"call":"batch","ids":[]}""", full))
        assertEquals(true, told("""{"call":"lists","ids":[]}""", full))
        assertEquals(true, told("""{"call":"comment","id":"c1","change":"edit"}""", full))
        // It tries again by itself.
        assertEquals(false, told("""{"call":"sync"}""", full))
        // Some other failure: nothing about room.
        assertEquals(false, told("""{"call":"batch","ids":[]}""", "not_known"))
    }
}
