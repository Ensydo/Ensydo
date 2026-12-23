package com.ensydo.nativeapp.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A lists call's end as the app reads it (org.json is Robolectric's). */
@RunWith(RobolectricTestRunner::class)
class DriverSyncNoteTest {
    private fun note(call: String) = syncNote(JSONObject("""{"op":"done","call":$call,"error":null}"""))

    // @feature:areas.manage
    @Test
    fun aMadeAreaIsSaidToBeOneAndAMadeListIsNot() {
        assertEquals(SyncNote.ListsDone("a1", area = true), note("""{"call":"lists","made":"a1","madeArea":true,"ids":["a1"]}"""))
        assertEquals(SyncNote.ListsDone("l1"), note("""{"call":"lists","made":"l1","ids":["l1"]}"""))
    }

    // @feature:views.saved-filters
    @Test
    fun aMadeFilterIsSaidToBeOne() {
        assertEquals(SyncNote.ListsDone("f1", filter = true), note("""{"call":"lists","made":"f1","madeFilter":true,"ids":["f1"]}"""))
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

    // The first sync's notes and a sync's lists left out at the storage limit, as the core tells them (crates/ensydo-core/tests/sync.rs).
    // @feature:sync.first-sync
    @Test
    fun aFirstSyncIsSaidWithWhatItPulled() {
        assertEquals(SyncNote.FirstSync(true, 12), syncNote(JSONObject("""{"op":"firstSync","on":true,"pulled":12}""")))
        assertEquals(SyncNote.FirstSync(false, 12), syncNote(JSONObject("""{"op":"firstSync","on":false,"pulled":12}""")))
    }

    // @feature:sync.limits
    @Test
    fun listsLeftOutNameWhoseLimit() {
        assertEquals(SyncNote.LeftOut("shared_storage_full"), syncNote(JSONObject("""{"op":"leftOut","code":"shared_storage_full"}""")))
        assertEquals(SyncNote.LeftOut("storage_full"), syncNote(JSONObject("""{"op":"leftOut","code":"storage_full"}""")))
        assertEquals(SyncNote.FirstSync(true, 0), syncNote(JSONObject("""{"op":"firstSync","on":true,"pulled":0}""")))
    }
}
