package com.ensydo.nativeapp.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A lists call's end as the app reads it (org.json is Robolectric's). */
@RunWith(RobolectricTestRunner::class)
class DriverSyncNoteTest {
    private fun note(call: String) = Driver.syncNote(JSONObject("""{"op":"done","call":$call,"error":null}"""))

    // @feature:areas.manage
    @Test
    fun aMadeAreaIsSaidToBeOneAndAMadeListIsNot() {
        assertEquals(SyncNote.ListsDone("a1", area = true), note("""{"call":"lists","made":"a1","madeArea":true,"ids":["a1"]}"""))
        assertEquals(SyncNote.ListsDone("l1"), note("""{"call":"lists","made":"l1","ids":["l1"]}"""))
    }

    // @feature:onboarding.local-mode
    @Test
    fun theInboxAStartMadeIsTakenAsTheInboxNotOpened() {
        assertEquals(SyncNote.InboxMade("in"), note("""{"call":"lists","made":"in","madeInbox":true,"ids":["in"]}"""))
        // There already: nothing written, still the Inbox.
        assertEquals(SyncNote.InboxMade("in"), note("""{"call":"lists","made":"in","madeInbox":true,"ids":[]}"""))
    }

    // @feature:board.columns
    @Test
    fun anAddedSectionIsSaidToBeOne() {
        assertEquals(SyncNote.SectionAdded("s1"), note("""{"call":"lists","added":"s1","ids":["s1"]}"""))
    }
}
