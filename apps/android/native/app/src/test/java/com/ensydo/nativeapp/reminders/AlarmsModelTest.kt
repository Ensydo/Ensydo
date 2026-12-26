package com.ensydo.nativeapp.reminders

import com.ensydo.shared.Alarms
import java.util.TimeZone
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's alarms screen (`screens/alarms.rs`) read into values. */
@RunWith(RobolectricTestRunner::class)
class AlarmsModelTest {
    private val zone = TimeZone.getDefault()

    @After
    fun tearDown() = TimeZone.setDefault(zone)

    @Test
    fun theCoresAlarmsInItsOrder() {
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"))
        val alarms = AlarmsModel.parse(JSONObject(SCREEN))!!
        assertEquals(listOf("t1", "h1", "h1", "t1"), alarms.map { it.id })
        val (start, habit, streak, snooze) = alarms
        assertEquals("Call Anna", start.title)
        assertEquals("Work", start.list)
        assertTrue(!start.habit && !start.inbox)
        assertEquals("2026-12-16", start.occ)
        assertTrue(habit.habit)
        assertNull(habit.list)
        // A streak's reminder without its subject is still a routine's.
        assertTrue(streak.habit)
        assertEquals("", streak.title)
        // A snooze isn't floating: its instant as the core gave it.
        assertNull(snooze.local)
        assertEquals(1_797_427_800_000L, snooze.at)
    }

    /** What the notification says of it (`note`, `until`, …), and a list kept before it had them. */
    @Test
    fun whatItSaysComesWithIt() {
        val s = JSONObject(SCREEN).put("timeFormat", "24")
        s.getJSONArray("reminders").getJSONObject(1).put("note", JSONObject("""{"said":"routineGoal","count":1,"target":3}""")).put("goal", JSONObject("""{"done":1,"total":3}"""))
        s.getJSONArray("reminders").getJSONObject(0).put("note", JSONObject("""{"said":"at","time":"16:00"}""")).put("until", "2026-12-16T16:00")
            .put("notes", "Bring the keys").put("checked", JSONObject("""{"done":2,"total":4}"""))
        val (start, habit, streak) = AlarmsModel.parse(s)!!
        assertEquals(listOf("at", "16:00", "2026-12-16T16:00", "Bring the keys", Progress(2, 4), "24"), listOf(start.note?.said, start.note?.time, start.until, start.notes, start.checked, start.timeFormat))
        assertEquals(listOf("routineGoal", Progress(1, 3), "teal"), listOf(habit.note?.said, habit.goal, habit.color))
        assertEquals(listOf(null, null, "", null, null), listOf(streak.note, streak.until, streak.notes, streak.goal, streak.color))
        assertEquals("auto", AlarmsModel.parse(JSONObject(SCREEN))!!.first().timeFormat)
    }

    @Test
    fun aFloatingOneGoesByItsWallClockInThePhonesZone() {
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"))
        val start = AlarmsModel.parse(JSONObject(SCREEN))!!.first()
        // 15:00 in Berlin.
        assertEquals(1_797_429_600_000L, start.at)
        assertEquals(Alarms.instant("2026-12-16T15:00"), start.at)
        // The phone went to London: 15:00 there, an hour later.
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/London"))
        assertEquals(1_797_429_600_000L + 3_600_000L, start.at)
        // Shown once by its wall clock, wherever the phone is.
        assertEquals("t1@2026-12-16T15:00", start.key())
    }

    @Test
    fun loadingIsNotAnEmptyList() {
        assertNull(AlarmsModel.parse(JSONObject("""{"screen":"loading"}""")))
        assertEquals(emptyList<Alarm>(), AlarmsModel.parse(JSONObject("""{"screen":"alarms","reminders":[],"nextChangeAt":null}""")))
    }

    companion object {
        /** Shaped like the core's model (camelCase JSON, `Screen::Alarms`). */
        const val SCREEN = """{"screen":"alarms","nextChangeAt":1797429600000,"reminders":[
            {"id":"t1","at":1797429600000,"source":"start","occ":"2026-12-16","local":"2026-12-16T15:00",
             "subject":{"title":"Call Anna","icon":null,"color":null,"habit":false,"listId":"l1","listName":"Work","inbox":false}},
            {"id":"h1","at":1797433200000,"source":"habit","occ":"2026-12-16","local":"2026-12-16T16:00",
             "subject":{"title":"Read","icon":null,"color":"teal","habit":true,"listId":null,"listName":null,"inbox":false}},
            {"id":"h1","at":1797454800000,"source":"streak","occ":"2026-12-16","local":"2026-12-16T22:00","subject":null},
            {"id":"t1","at":1797427800000,"source":"snooze","occ":"2026-12-16","local":null,
             "subject":{"title":"Call Anna","icon":null,"color":null,"habit":false,"listId":"l1","listName":"Work","inbox":false}}
        ]}"""
    }
}
