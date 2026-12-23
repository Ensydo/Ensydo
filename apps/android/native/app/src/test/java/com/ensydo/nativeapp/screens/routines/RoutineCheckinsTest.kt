package com.ensydo.nativeapp.screens.routines

import com.ensydo.nativeapp.core.ScreenSource
import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Checking a routine in, on the core's own JSON (src/test/resources/routine-day.json, written by
 * crates/ensydo-core/tests/routine.rs): the day its sheets show, how check-ins end, and the event a
 * tap sends.
 */
@RunWith(RobolectricTestRunner::class)
class RoutineCheckinsTest {
    private val sample = JSONObject(javaClass.getResource("/routine-day.json")!!.readText())

    @Test
    fun readsTheDayAsTheCoreSendsIt() {
        val d = RoutineDayModel.parse(sample.getJSONObject("pages"))
        assertEquals("p", d.id)
        assertEquals(0L, d.days)
        assertEquals("pages", d.unit)
        assertEquals(10.0, d.amount, 0.0)
        assertEquals(20.0, d.need, 0.0)
        assertEquals(5.0, d.step, 0.0)
        assertEquals(listOf(5.0, 10.0, 20.0), d.steps)
        assertTrue(d.less && d.more && d.all)
        // An amount: typed in, +n steps; Do: Skip this day and All.
        assertTrue(d.field && d.canSkipDay && d.canAll)
        assertTrue(d.thisYear)
        assertNull(d.turn)
        val s = RoutineDayModel.parse(sample.getJSONObject("slip"))
        assertEquals("avoid", s.kind)
        // Avoid: no Skip this day, no All.
        assertFalse(s.canSkipDay || s.canAll)
    }

    @Test
    fun aTapBuildsItsJsonOnlyWhenSent() {
        // Not JSON: nothing parses it on the tap (the main thread), only in `send { … }`.
        val undo = Taps.undo("{")
        assertThrows(JSONException::class.java) { undo() }
    }

    @Test
    fun readsHowCheckinsEnded() {
        val calls = sample.getJSONArray("calls")
        val ends = List(calls.length()) { CheckinEnd.parse(calls.getJSONObject(it).toString()) }
        // 10 pages: written, no toast; Avoid's table day: its Add sheet; its ring: Log a slip first;
        // the slip: written, "Slip logged" with an Undo to the day as it was.
        assertNull(ends[0])
        assertEquals(CheckinEnd.Ask(DayAsk("s", "2026-10-29", DaySheet.Add)), ends[1])
        assertEquals(CheckinEnd.Ask(DayAsk("s", "2026-10-29", DaySheet.Slip)), ends[2])
        val toast = ends[3] as CheckinEnd.Toast
        assertTrue(toast.slip)
        assertEquals(0, JSONObject(toast.undo).getInt("count"))
    }

    // @feature:habits.watch
    @Test
    fun aCheckinThatCantBeSavedYetSaysSo() {
        // Whose list the routine is in isn't known (the stored lists can't be read): nothing was
        // written, and the toast says to try again shortly, not that the change was lost.
        assertEquals(CheckinEnd.NotYet, CheckinEnd.parse(sample.getJSONObject("notKnown").toString()))
        // A check-in that failed in the engine (no outcome) still says it wasn't saved.
        assertEquals(CheckinEnd.Failed, CheckinEnd.parse("""{"call":"checkin","id":"h","date":"2026-10-29","outcome":null,"error":"disk"}"""))
        // A routine the user only watches: its check-in changes nothing and says nothing.
        assertNull(CheckinEnd.parse("""{"call":"checkin","id":"h","date":"2026-10-29","outcome":{"outcome":"nothing"}}"""))
    }

    // @feature:habits.watch
    @Test
    fun anyRoutineChangeThatCantBeSavedYetSaysToTryAgain() {
        // Archive, Describe or Save, Move and Share refused for the same reason (the core's
        // `not_known`): to try again shortly, not to reload; nothing was lost.
        for (call in listOf(
            """{"call":"routineSet","id":"h","set":{"set":"archived","archived":true},"name":"Walk","error":"not_known"}""",
            """{"call":"routineSaved","id":"h","created":false,"error":"not_known"}""",
            """{"call":"routineMoved","id":"h","moved":null,"name":"Walk","list":null,"listName":null,"toast":false,"error":"not_known"}""",
            """{"call":"routineShared","id":"h","name":"Walk","error":"not_known"}""",
        )) {
            assertEquals(call, CheckinEnd.NotYet, CheckinEnd.parse(call))
        }
        // Any other error still says the change wasn't saved, and Leave's says to check the connection.
        assertEquals(CheckinEnd.Failed, CheckinEnd.parse("""{"call":"routineSet","id":"h","set":{"set":"archived","archived":true},"name":"Walk","error":"disk"}"""))
        assertEquals(CheckinEnd.LeaveFailed, CheckinEnd.parse("""{"call":"routineLeft","id":"h","error":"offline"}"""))
    }

    // @feature:habits.check-in
    @Test
    fun aTapSendsTheCheckinEvent() {
        val sent = mutableListOf<JSONObject>()
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                sent += event()
            }
        }
        screens.checkin("h", "2026-10-29", Taps.who(null))
        screens.checkin("h", "2026-10-29", Taps.undo("""{"count":1,"skipped":false,"for":null}"""))
        val e = sent[0]
        assertEquals("routine", e.getString("feature"))
        assertEquals("checkin", e.getString("event"))
        assertEquals("h", e.getString("id"))
        assertEquals("2026-10-29", e.getString("date"))
        assertTrue(e.getLong("now") > 0)
        assertEquals("""{"tap":"who","member":null}""", e.getJSONObject("tap").toString())
        assertTrue(sent[1].getJSONObject("tap").getJSONObject("change").isNull("for"))
        assertEquals(
            """{"screen":"routineDay","id":"h","date":"2026-10-29"}""",
            RoutineDayViewModel.key("h", "2026-10-29"),
        )
    }
}
