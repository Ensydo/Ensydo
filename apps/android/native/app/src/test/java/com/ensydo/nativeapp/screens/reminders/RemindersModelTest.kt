package com.ensydo.nativeapp.screens.reminders

import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.Inbox
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's Reminders tool (screens/reminders.rs) as the app reads it. */
@RunWith(RobolectricTestRunner::class)
class RemindersModelTest {
    private val json = """
        {"screen":"reminders",
         "missed":[{"last":{"id":"t1","at":1797325200000,"source":"start","occ":"2026-12-15",
            "subject":{"title":"Call","icon":null,"color":null,"habit":false,"listId":"u1","listName":"","inbox":true},
            "kind":"repeat","date":"2026-12-15","time":"09:00","mark":{"kind":"lucide","name":"inbox"},
            "note":{"said":"at","time":"09:00"},"checkable":true,"snoozable":true},
           "occs":["2026-12-14","2026-12-15"],"seen":false,"today":true}],
         "unseen":1,
         "days":[{"date":"2026-12-15","today":true,"reminders":[]},
                 {"date":"2026-12-16","today":false,"reminders":[{"id":"walk","at":1797400800000,"source":"habit","occ":"2026-12-16",
            "subject":{"title":"Walk","icon":"lucide:footprints","color":"blue","habit":true,"listId":null,"listName":null,"inbox":false},
            "kind":"habit","date":"2026-12-16","time":"08:00","mark":null,"note":{"said":"routine"},
            "checkable":false,"snoozable":false},
            {"id":"d","at":1797400900000,"source":"deadline","occ":"","subject":null,"kind":"task","date":"2026-12-16","time":"16:00","mark":null,
            "note":{"said":"deadline","when":{"day":{"date":"2026-12-17","time":"17:00","days":1,"word":"tomorrow"},"time":"17:00"}}}]}],
         "kinds":[{"kind":"task","count":3,"on":false},{"kind":"habit","count":1,"on":true}],
         "nextChangeAt":1797400800000}
    """.trimIndent()

    // @feature:reminders.missed
    @Test
    fun readsMissedWithTheirDaysAndSeen() {
        val m = RemindersModel.parse(JSONObject(json))
        val missed = m.missed.single()
        assertEquals(listOf("2026-12-14", "2026-12-15"), missed.occs)
        assertFalse(missed.seen)
        assertTrue(missed.today)
        assertEquals(1, m.unseen)
        val r = missed.last
        assertEquals(ReminderKind.Repeat, r.kind)
        assertEquals(1797325200000L, r.at)
        assertEquals("09:00", r.time)
        assertEquals("", r.list)
        assertTrue(r.inbox)
        assertEquals(ListGlyph.Lucide(LucidePaths.Inbox), r.mark)
        assertEquals(ReminderNote("at", time = "09:00"), r.note)
        assertTrue(r.checkable)
        assertTrue(r.snoozable)
    }

    // @feature:reminders.page
    @Test
    fun readsTheDaysAndTheFilter() {
        val m = RemindersModel.parse(JSONObject(json))
        assertEquals(listOf("2026-12-15", "2026-12-16"), m.days.map { it.date })
        assertTrue(m.days[0].today)
        assertTrue(m.days[0].reminders.isEmpty())
        val walk = m.days[1].reminders[0]
        assertTrue(walk.habit)
        assertNull(walk.list)
        assertEquals("lucide:footprints", walk.icon)
        assertEquals(ReminderNote("routine"), walk.note)
        // Another day's routine: no box, no snooze (the core's facts).
        assertFalse(walk.checkable)
        assertFalse(walk.snoozable)
        // Not in the view: no subject, no title.
        val d = m.days[1].reminders[1]
        assertNull(d.title)
        assertEquals(
            ReminderNote("deadline", `when` = NoteWhen(DateFact("2026-12-17", "17:00", 1, "tomorrow"), "17:00")),
            d.note,
        )
        assertEquals(listOf(KindChip(ReminderKind.Task, 3, false), KindChip(ReminderKind.Habit, 1, true)), m.kinds)
        assertTrue(m.filtered)
        assertEquals(1797400800000L, m.nextChangeAt)
    }

    // @feature:reminders.page
    @Test
    fun theChosenKindsTravelInTheKey() {
        assertEquals("""{"screen":"reminders"}""", remindersKey(emptySet()))
        assertEquals(
            """{"screen":"reminders","kinds":["task","habit"]}""",
            remindersKey(setOf(ReminderKind.Habit, ReminderKind.Task)),
        )
    }
}
