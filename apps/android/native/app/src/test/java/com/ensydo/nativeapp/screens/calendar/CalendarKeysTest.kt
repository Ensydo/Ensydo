package com.ensydo.nativeapp.screens.calendar

import com.ensydo.nativeapp.ui.KeyAct
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The calendar's keys (the web's D W M X A, 1 to 5, P, J K): its views, Plan and a page either way. */
class CalendarKeysTest {
    private val picked = mutableListOf<CalendarRange>()
    private val steps = mutableListOf<Int>()
    private val plan = PlanState()

    // @feature:keys.calendar
    @Test
    fun theViewsPlanAndPages() {
        val keys = calendarKeys(null, plan, { picked += it }) { steps += it }
        for (a in listOf(KeyAct.CalDay, KeyAct.CalWeek, KeyAct.CalMonth, KeyAct.CalDays, KeyAct.CalSchedule)) {
            assertTrue(keys.can(a))
            keys.run(a)
        }
        assertEquals(listOf(CalendarRange.Day, CalendarRange.Week, CalendarRange.Month, CalendarRange.ThreeDays, CalendarRange.Schedule), picked)
        keys.run(KeyAct.CalPlan)
        assertTrue(plan.on)
        keys.run(KeyAct.CalPlan)
        assertFalse(plan.on)
        keys.run(KeyAct.CalLater)
        keys.run(KeyAct.CalEarlier)
        assertEquals(listOf(1, -1), steps)
    }

    // @feature:keys.calendar
    @Test
    fun onlyTheViewsAHostsSwitchOffers() {
        val keys = calendarKeys(ViewSwitcher(listOf(CalendarRange.Week, CalendarRange.Month)) { _, _ -> }, plan, { picked += it }) { steps += it }
        assertTrue(keys.can(KeyAct.CalWeek))
        assertFalse(keys.can(KeyAct.CalDay))
        assertFalse(keys.can(KeyAct.CalSchedule))
        assertFalse(keys.can(KeyAct.Help))
    }
}
