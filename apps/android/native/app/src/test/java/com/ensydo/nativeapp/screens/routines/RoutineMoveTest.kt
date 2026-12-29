package com.ensydo.nativeapp.screens.routines

import com.ensydo.nativeapp.core.ScreenSource
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The Move sheet on the core's own JSON (src/test/resources/routine-move.json, written by
 * crates/ensydo-core/tests/routine.rs): the sheets it reads, the events it sends and how they end.
 */
// @feature:habits.move
@RunWith(RobolectricTestRunner::class)
class RoutineMoveTest {
    private val sample = JSONObject(javaClass.getResource("/routine-move.json")!!.readText())

    @Test
    fun readsTheSheets() {
        val sheets = sample.getJSONArray("sheets")
        val mine = RoutineMoveModel.parse(sheets.getJSONObject(0))
        assertEquals("h", mine.id)
        assertEquals("Read", mine.name)
        assertNull(mine.list)
        assertEquals(false, mine.onlyMe)
        assertEquals("together", mine.mode)
        assertEquals(listOf("Home", "Solo"), mine.lists.map { it.name })
        assertEquals(listOf(true, false), mine.lists.map { it.others })
        assertEquals(MovePick(null, "together"), mine.pick)
        assertEquals(MoveAction.None, mine.action)
        val home = sample.getJSONArray("calls").getJSONObject(0).getString("list")
        val toHome = RoutineMoveModel.parse(sheets.getJSONObject(1))
        assertEquals(MoveAction.MoveTo(home, "Home"), toHome.action)
        assertEquals(listOf(true, false), toHome.lists.map { it.picked })
        assertEquals(true, toHome.modeShown)
        val shared = RoutineMoveModel.parse(sheets.getJSONObject(2))
        assertEquals(home, shared.list)
        assertEquals(true, shared.onlyMe)
        assertEquals(listOf(true, false), shared.lists.map { it.current })
        assertEquals(MoveAction.Save, RoutineMoveModel.parse(sheets.getJSONObject(3)).action)
        val toMe = RoutineMoveModel.parse(sheets.getJSONObject(4))
        assertEquals(MoveAction.MoveToMe, toMe.action)
        assertEquals(MovePick(null, "each"), toMe.pick)
        assertEquals(true, toMe.onlyMePicked)
        assertEquals(false, toMe.modeShown)
    }

    @Test
    fun aPickIsTheSheetsKey() {
        assertEquals("""{"screen":"routineMove","id":"h"}""", RoutineMoveViewModel.key("h", null))
        assertEquals(
            """{"screen":"routineMove","id":"h","pick":{"list":null,"mode":"each"}}""",
            RoutineMoveViewModel.key("h", MovePick(null, "each")),
        )
    }

    @Test
    fun sendsTheCoresEvents() {
        val sent = mutableListOf<JSONObject>()
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                sent += event()
            }
        }
        val events = sample.getJSONArray("events")
        for (i in 0 until events.length()) {
            val e = events.getJSONObject(i)
            screens.moveRoutine(e.getString("id"), if (e.isNull("list")) null else e.getString("list"), e.getString("mode"))
        }
        for (i in 0 until events.length()) {
            val want = events.getJSONObject(i).apply { remove("now") }
            val got = sent[i]
            assertEquals(true, got.getLong("now") > 0)
            got.remove("now")
            assertEquals(want.toString(), got.toString())
        }
    }

    @Test
    fun aMoveOpensTheNewRoutineAndToastsUnlessOnlyItsModeChanged() {
        val calls = sample.getJSONArray("calls")
        val ends = List(calls.length()) { CheckinEnd.parse(calls.getJSONObject(it).toString()) }
        // The IDs are the sample's own: they change when it's written anew.
        val (there, same, back) = List(3) { calls.getJSONObject(it).getString("moved") }
        assertEquals(3, setOf("h", there, back).size)
        assertEquals(there, same)
        assertEquals(CheckinEnd.Moved("h", there, "Read", "Home", true), ends[0])
        assertEquals(
            CheckinEnd.Moved(there, there, "Read", "Home", false),
            ends[1],
        )
        assertEquals(
            CheckinEnd.Moved(there, back, "Read", null, true),
            ends[2],
        )
        // A move the core refused says so.
        val failed = calls.getJSONObject(0).put("error", "nope").toString()
        assertEquals(CheckinEnd.Failed, CheckinEnd.parse(failed))
    }
}
