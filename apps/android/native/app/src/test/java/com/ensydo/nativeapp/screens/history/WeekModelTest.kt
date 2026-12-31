package com.ensydo.nativeapp.screens.history

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's Your week (screens/week.rs) as the app reads it, its key, and the Move it sends. */
@RunWith(RobolectricTestRunner::class)
class WeekModelTest {
    // @feature:history.week
    @Test
    fun readsTheDaysAndWhatWaits() {
        val m = WeekModel.parse(
            JSONObject(
                """{"screen":"week","days":[{"date":"2026-12-15","done":0},{"date":"2026-12-16","done":3}],"done":3,""" +
                    """"waiting":[{"row":{"id":"t1","title":"Call Ana","done":false,"listId":"l1","listName":"Home","repeats":true},"count":2,"unit":"months"},""" +
                    """{"row":{"id":"t2","title":"Read","done":false,"listId":"l1"},"count":3,"unit":"weeks"},""" +
                    """{"row":{"id":"t3","title":"Post","done":false,"listId":"l1"},"count":8,"unit":"days"}],"waitingCount":9}""",
            ),
        )
        assertEquals(listOf(WeekDay("2026-12-15", 0), WeekDay("2026-12-16", 3)), m.days)
        assertEquals(3, m.done)
        assertEquals(9, m.waitingCount)
        assertEquals(listOf("t1" to 2, "t2" to 3, "t3" to 8), m.waiting.map { it.row.id to it.count })
        assertEquals(listOf(Waiting.Unit.Months, Waiting.Unit.Weeks, Waiting.Unit.Days), m.waiting.map { it.unit })
        assertEquals("Home", m.waiting.first().row.listName)
        assertEquals(true, m.waiting.first().row.repeats)
    }

    // @feature:history.week
    @Test
    fun showAllIsInTheKeyAndMoveNamesItsTask() {
        assertEquals("""{"screen":"week"}""", WeekViewModel.key(false))
        assertEquals("""{"screen":"week","all":true}""", WeekViewModel.key(true))
        assertEquals(
            """{"feature":"batch","event":"reschedule","now":5,"to":"tomorrow","ids":["t1"]}""",
            WeekViewModel.moveEvent("t1", "tomorrow", 5).toString(),
        )
        assertEquals(
            """{"feature":"batch","event":"reschedule","now":5,"to":{"on":"2027-01-08"},"ids":["t1"]}""",
            WeekViewModel.moveEvent("t1", "2027-01-08", 5).toString(),
        )
    }
}
