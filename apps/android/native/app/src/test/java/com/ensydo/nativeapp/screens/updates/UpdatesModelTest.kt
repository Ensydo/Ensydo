package com.ensydo.nativeapp.screens.updates

import com.ensydo.nativeapp.screens.search.Ago
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's Updates › For you (screens/updates.rs, feed.rs) as the app reads it: the JSON is the core's own output. */
@RunWith(RobolectricTestRunner::class)
class UpdatesModelTest {
    private val json = """
        {"screen":"updates","fresh":1,"nothingNew":false,"missed":[],"cards":[{"key":"2026-12-16|task|t1","item":"t1",
         "day":{"date":"2026-12-16","time":null,"days":0,"word":"today"},"firstOfDay":true,
         "task":{"id":"t1","listId":"l1","listName":"Home","kind":"task","title":"Shop","done":false,"cancelled":false,"hasNotes":false,
          "priority":0,"pinned":false,"start":null,"deadline":null,"missed":false,"overdue":false,"evening":false,"someday":false,
          "repeats":false,"reminds":false,"progress":null,"tags":[],"assignee":null,"section":null,"parent":null,"comments":1,"unread":1,
          "attachments":0,"when":null,"tagColor":null,"listMark":{"icon":{"kind":"lucide","name":"list"},"color":null,"inbox":false}},
         "onList":false,"lines":[{"key":"c1","kind":"comment","by":{"id":"bob","name":"","you":false,
          "avatar":{"picture":null,"color":"teal","letters":""}},"fresh":true,"says":[{"said":"commented","count":1}],"viaAi":false,
          "quote":"note c1","when":{"ago":{"count":1,"unit":"hour"},"today":true,"time":"11:00"},"entries":1}],"folded":0,"fresh":1}],
         "more":false,"look":["l1"],"empty":false}
    """.trimIndent()

    // @feature:updates.for-you
    @Test
    fun readsTheCardsAndWhatsNew() {
        val m = UpdatesModel.parse(JSONObject(json))
        assertEquals(1, m.fresh)
        assertFalse(m.nothingNew)
        assertEquals(listOf("l1"), m.look)
        assertNull(m.seenAt)
        val card = m.cards.single()
        assertEquals("Shop", card.task?.title)
        assertEquals("today", card.day.word)
        assertTrue(card.firstOfDay)
        val line = card.lines.single()
        assertEquals("bob", line.by?.id)
        assertEquals("", line.by?.name)
        assertTrue(line.fresh)
        assertEquals(listOf(Said("commented")), line.says)
        assertEquals("note c1", line.quote)
        assertEquals(LineWhen(Ago(1, Ago.Unit.Hour), true, "11:00"), line.`when`)
    }

    // @feature:updates.for-you
    @Test
    fun readsWhatEachChangeCarries() {
        val moved = FeedParse.said(JSONObject("""{"said":"movedTo","list":"","inbox":true,"count":2}"""))
        assertEquals(Said("movedTo", count = 2, list = "", inbox = true), moved)
        // No list: "another list".
        assertNull(FeedParse.said(JSONObject("""{"said":"movedFrom","list":null,"inbox":false,"count":1}""")).list)
        val section = FeedParse.said(JSONObject("""{"said":"sectionMoved","from":{"is":"none"},"to":{"is":"named","name":"Later"},"count":1}"""))
        assertEquals(SectionSaid.None, section.from)
        assertEquals(SectionSaid.Named("Later"), section.to)
        val cards = FeedParse.cards(
            org.json.JSONArray(
                """[{"key":"k","item":"l2","day":{"date":"2026-12-15","time":null,"days":-1,"word":"yesterday"},"firstOfDay":false,
                "list":{"id":"l2","name":"Trip","mark":{"icon":{"kind":"lucide","name":"list"},"color":"sky","inbox":false},"trashed":true},
                "onList":true,"lines":[{"key":"e","kind":"edited","fresh":false,"says":[{"said":"listRenamed","area":false,"count":1}],
                "detail":{"detail":"names","old":"Trip","new":"Lisbon"},"viaAi":true,"when":{"today":false,"time":"09:05"},"entries":1}],
                "folded":2,"fresh":0}]""",
            ),
        )
        val c = cards.single()
        assertTrue(c.onList)
        assertTrue(c.list!!.trashed)
        assertEquals("sky", c.list!!.mark?.color)
        assertEquals(2, c.folded)
        val l = c.lines.single()
        assertNull(l.by)
        assertTrue(l.viaAi)
        assertEquals(Detail.Names("Trip", "Lisbon"), l.detail)
        assertNull(l.`when`.ago)
    }

    @Test
    fun theKeyCarriesWhenItOpenedAndHowMany() {
        assertEquals("""{"screen":"updates","opened":5}""", updatesKey(5, 0))
        assertEquals(80, JSONObject(updatesKey(5, 80)).getInt("limit"))
        val look = lookEvent(9, listOf("l1"))
        assertEquals("updates", look.getString("feature"))
        assertEquals("look", look.getString("event"))
        assertEquals("l1", look.getJSONArray("spaces").getString(0))
    }
}
