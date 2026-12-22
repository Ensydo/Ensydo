package com.ensydo.nativeapp.reminders

import androidx.test.core.app.ApplicationProvider
import android.content.Context
import com.ensydo.nativeapp.ui.RowWords
import com.ensydo.shared.Alarms
import java.util.Locale
import java.util.TimeZone
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Calendar events' reminders in the core's alarms screen (alarms-events.json, written by the
 * core's test), read into the alarms the phone fires, and their notification's line.
 */
// @feature:calendars.notifications
@RunWith(RobolectricTestRunner::class)
class EventAlarmsTest {
    private val zone = TimeZone.getDefault()
    private val json = JSONObject(javaClass.getResource("/alarms-events.json")!!.readText())
    private val words = RowWords("Today", "Tomorrow", "Yesterday", { "" }, Locale.UK, true)
    private val res = ApplicationProvider.getApplicationContext<Context>().resources

    @After
    fun tearDown() = TimeZone.setDefault(zone)

    @Test
    fun theEventsAreAlarmsInTheCoresOrder() {
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"))
        val alarms = AlarmsModel.parse(json)!!
        assertEquals(listOf("event:home/d", "event:home/a", "event:trips/t", "event:trips/s", "event:home/e"), alarms.map { it.id })
        assertTrue(alarms.all { it.source == "event" && !it.habit && it.event != null })
        val (_, lunch, trip, show) = alarms
        assertEquals("Lunch", lunch.title)
        // A timed one is at its instant.
        assertNull(lunch.local)
        assertEquals(1_797_331_800_000L, lunch.at)
        // An all-day one at 9:00 wherever the phone is.
        assertEquals("2026-12-16T09:00", trip.local)
        assertEquals(Alarms.instant("2026-12-16T09:00"), trip.at)
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/London"))
        assertEquals(Alarms.instant("2026-12-16T09:00"), trip.at)
        assertEquals(1_797_408_000_000L + 3_600_000L, trip.at)
        assertEquals("Trips", show.event!!.calendar)
        assertEquals("Hall 2", show.event?.location)
    }

    @Test
    fun theLineSaysWhenItStartsFromTheRemindersDayAndWhere() {
        val (_, lunch, trip, show) = AlarmsModel.parse(json)!!
        assertEquals("At 12:00", EventNotices.line(res, lunch.event!!, words))
        assertEquals("All day today", EventNotices.line(res, trip.event!!, words))
        assertEquals("Tomorrow at 00:30 · Hall 2", EventNotices.line(res, show.event!!, words))
    }
}
