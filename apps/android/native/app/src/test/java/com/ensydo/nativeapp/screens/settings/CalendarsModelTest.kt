package com.ensydo.nativeapp.screens.settings

import com.ensydo.nativeapp.screens.search.Ago
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Settings › Calendars' model read from the core's screen (calendars-settings.json, written by the core's test). */
// @feature:calendars.manage
@RunWith(RobolectricTestRunner::class)
class CalendarsModelTest {
    private val model = CalendarsModel.parse(JSONObject(javaClass.getResource("/calendars-settings.json")!!.readText()))

    @Test
    fun readsTheCalendarsInTheCoresOrderWithHowTheirFetchingGoes() {
        assertEquals(listOf("home", "work", "school", "trips"), model.calendars.map { it.id })
        val (home, work, school, trips) = model.calendars
        assertEquals("Family", home.name)
        assertEquals("green", home.color)
        assertEquals(Ago(5, Ago.Unit.Minute), home.updatedAgo)
        assertTrue(home.fetched && home.error == null && !home.loading)
        assertEquals("upstream:404", work.error)
        // The link short, without its password; the whole link for Change link.
        assertEquals("calendar.example/…/basic.ics", work.shortUrl)
        assertTrue(work.url.startsWith("https://user:pw@"))
        assertTrue(school.loading && !school.fetched)
        assertNull(school.updatedAgo)
        assertTrue(trips.hidden)
        assertEquals("hue:200:soft", trips.color)
        assertTrue(model.refreshing)
        assertEquals("red", model.freshColor)
    }

    // @feature:calendars.notifications
    @Test
    fun readsEachCalendarsNotificationsAndTheChoices() {
        val (home, work) = model.calendars
        assertEquals("30", home.notify)
        assertTrue(home.notifyAllDay)
        assertEquals("off", work.notify)
        assertEquals(listOf("off", "alarms", "0", "10", "30", "60"), model.notifyChoices.map { it.value })
        assertNull(model.notifyChoices[2].before)
        val hour = model.notifyChoices[5].before!!
        assertEquals(Triple("before", 1, "hour"), Triple(hour.kind, hour.amount, hour.unit))
        assertEquals("09:00", model.allDayAt)
    }

    // @feature:calendars.add-ics
    @Test
    fun readsTheFormsCheck() {
        val check = model.check!!
        assertNull(check.id)
        assertEquals("invalid_url", check.error)
        assertFalse(check.checking || check.done)
        val none = CalendarsModel.parse(JSONObject("""{"calendars":[],"refreshing":false,"freshColor":"blue","check":null}"""))
        assertNull(none.check)
    }
}
