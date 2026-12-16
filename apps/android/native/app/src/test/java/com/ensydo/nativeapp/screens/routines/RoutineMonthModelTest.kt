package com.ensydo.nativeapp.screens.routines

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A routine's month on the core's own JSON (src/test/resources/routine-month.json, written by
 * crates/ensydo-core/tests/routine.rs): what each day shows and what its tap does, as the core says.
 */
@RunWith(RobolectricTestRunner::class)
class RoutineMonthModelTest {
    private val sample = JSONObject(javaClass.getResource("/routine-month.json")!!.readText())

    @Test
    fun readsThePlainMonth() {
        val m = RoutineMonthModel.parse(sample.getJSONObject("plain"))
        assertEquals("2026-10", m.month)
        assertEquals("2026-09", m.prev)
        assertNull(m.next)
        assertEquals(listOf(1, 2, 3, 4, 5, 6, 0), m.weekdays)
        assertEquals(3, m.pad)
        assertEquals(31, m.days.size)
        val d = { n: Int -> m.days[n - 1] }
        assertEquals("done", d(27).state)
        assertEquals(true, d(27).onFill)
        assertEquals(MonthTap.Cycle, d(27).tap)
        assertEquals("skipped", d(26).state)
        assertEquals(true, d(29).today)
        assertEquals(true, d(30).ahead)
        assertNull(d(30).tap)
        assertEquals(MonthHint.Plain, m.hint)
    }

    @Test
    fun readsACountsMonth() {
        val m = RoutineMonthModel.parse(sample.getJSONObject("pages"))
        val d = m.days[27]
        assertEquals("2026-10-28", d.date)
        assertEquals("partial", d.state)
        assertEquals(90, d.pie)
        assertEquals(MonthTap.Edit, d.tap)
        assertEquals(MonthHint.Count, m.hint)
    }
}
