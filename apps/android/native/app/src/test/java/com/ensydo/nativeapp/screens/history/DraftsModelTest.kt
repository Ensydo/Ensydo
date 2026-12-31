package com.ensydo.nativeapp.screens.history

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's Drafts model (screens/drafts.rs) as the app reads it, and the events it sends. */
@RunWith(RobolectricTestRunner::class)
class DraftsModelTest {
    // @feature:history.drafts
    @Test
    fun readsTheDraftsWhatHappenedAndWhatChanged() {
        val json = JSONObject(
            """{"screen":"drafts","inbox":"in","drafts":[""" +
                """{"id":"t9","title":"Call Ana","list":{"name":"Home"},"fate":{"by":""},"day":"2026-12-16","days":0,"thisYear":true,"time":"11:59",""" +
                """"changes":[{"what":"title"},{"what":"body","line":"Bring cake"},{"what":"checklist","count":2}]},""" +
                """{"id":"c1","comment":true,"title":"","fate":{"moved":true,"to":{"inbox":true,"name":""}},"day":"2025-12-01","days":-380,"thisYear":false,"time":"08:00",""" +
                """"changes":[{"what":"comment","body":"Hi"}]}]}""",
        )
        val m = DraftsModel.parse(json)
        assertEquals("in", m.inbox)
        assertEquals(listOf("t9", "c1"), m.drafts.map { it.id })
        val (t, c) = m.drafts
        assertEquals(DraftList(false, "Home"), t.list)
        assertEquals(DraftFate(false, "", null), t.fate)
        assertEquals(listOf(DraftChange("title"), DraftChange("body", text = "Bring cake"), DraftChange("checklist", 2)), t.changes)
        assertEquals(true, c.comment)
        assertEquals(null, c.list)
        assertEquals(DraftFate(true, null, DraftList(true, "")), c.fate)
        assertEquals(DraftChange("comment", text = "Hi"), c.changes.single())
        assertEquals(false, c.thisYear)
        assertEquals(listOf(KeptDraft("t9", t.title, false), KeptDraft("c1", c.title, true)), DraftsModel.kept(json))
        assertEquals(emptyList<KeptDraft>(), DraftsModel.kept(JSONObject("""{"screen":"drafts","drafts":[]}""")))
    }

    /** A routine of Only me, and one whose list the user no longer has: neither row names a list. */
    // @feature:history.drafts
    @Test
    fun aRoutineOfOnlyMeOrOfAListThatIsGoneNamesNoList() {
        val json = JSONObject(
            """{"screen":"drafts","drafts":[{"id":"h1","title":"Read","own":true,"fate":{},"day":"2026-12-16","days":0,"thisYear":true,"time":"11:59","changes":[]},""" +
                """{"id":"h2","title":"Run","fate":{"gone":true},"day":"2026-12-16","days":0,"thisYear":true,"time":"11:59","changes":[]},""" +
                """{"id":"h3","title":"Row","list":{"name":"Home"},"fate":{"lost":true},"day":"2026-12-16","days":0,"thisYear":true,"time":"11:59","changes":[]}]}""",
        )
        val m = DraftsModel.parse(json)
        assertEquals(listOf(true, false, false), m.drafts.map { it.own })
        assertEquals(listOf(false, true, false), m.drafts.map { it.fate.gone })
        assertEquals(listOf(false, false, true), m.drafts.map { it.fate.lost })
        assertEquals(listOf(false, true, false), DraftsModel.kept(json).map { it.gone })
        assertEquals(listOf(false, false, true), DraftsModel.kept(json).map { it.lost })
    }

    // @feature:history.drafts
    @Test
    fun restoreAndLetGoAreTheHistoryEvents() {
        assertEquals(
            """{"feature":"history","event":"restoreDraft","now":5,"id":"t9","inbox":"in"}""",
            DraftsViewModel.restoreEvent("t9", "in", 5).toString(),
        )
        assertEquals("""{"feature":"history","event":"letGoDraft","now":5,"id":"t9"}""", DraftsViewModel.letGoEvent("t9", 5).toString())
    }
}
