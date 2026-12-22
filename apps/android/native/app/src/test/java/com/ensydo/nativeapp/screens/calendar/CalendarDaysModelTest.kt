package com.ensydo.nativeapp.screens.calendar

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's run of days (src/test/resources/calendar-days.json, the core's own JSON) parses whole. */
@RunWith(RobolectricTestRunner::class)
class CalendarDaysModelTest {
    private val model = CalendarDaysModel.parse(JSONObject(javaClass.getResource("/calendar-days.json")!!.readText()))

    // @feature:calendar.views
    @Test
    fun theRunIsItsDaysWithPlacedBlocks() {
        assertEquals("2026-12-14", model.from)
        assertEquals("2026-12-17", model.next)
        assertEquals(listOf("2026-12-14", "2026-12-15", "2026-12-16"), model.days.map { it.date })
        val tue = model.days[1]
        assertTrue(tue.today)
        assertEquals(2, tue.weekday)
        assertEquals(listOf("pr", "mom", "rep:water:2026-12-15"), tue.untimed.map { it.key })
        assertEquals(ItemKind.Ghost, tue.untimed[2].kind)
        val lunch = tue.blocks.single { it.item.key == "home/lunch" }
        assertEquals(listOf(720, 780, 0, 1), listOf(lunch.start, lunch.end, lunch.column, lunch.columns))
    }

    @Test
    fun scheduleIsFourteenDaysAWeekAPage() {
        val s = CalendarDaysModel.parse(JSONObject(javaClass.getResource("/calendar-schedule.json")!!.readText()))
        assertEquals(14, s.days.size)
        assertEquals("2026-12-22", s.next)
    }

    // @feature:calendar.events
    @Test
    fun anEventsDetailsParseFromTheCoresSample() {
        val e = CalendarEventModel.parse(JSONObject(javaClass.getResource("/calendar-event.json")!!.readText()))
        assertEquals("home/lunch", e.key)
        assertEquals(EventTime.Between(12 * 60, 13 * 60), e.time)
        assertEquals("Team" to "violet", e.calendar to e.color)
        assertTrue(e.tentative && e.joinUrl == null && e.answer == null)
        assertEquals("https://example.com/lunch", e.url)
        assertTrue(e.locationUrl!!.startsWith("https://www.openstreetmap.org/search?query=Caf"))
        assertEquals(EventGuest("Sam", "mailto:sam@example.com", "yes", true), e.organizer)
        assertEquals(listOf("Kim"), e.guests.map { it.name })
        assertEquals(Triple(1, 0, 1), Triple(e.yes, e.no, e.maybe))
        assertEquals(listOf(null, "https://example.com/menu"), e.description.map { it.href })
        assertEquals(listOf(EventAttachment("menu.pdf", "https://example.com/menu.pdf")), e.attachments)
        assertEquals(AddToCalendar("Lunch with Sam", false, 1797332400000, 1797336000000, "Café Luna, Main Street 4", "Table for two. Menu: https://example.com/menu", "https://example.com/lunch"), e.add)
    }
}
