package com.ensydo.nativeapp.screens.upcoming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** Where a day of the week strip is in Upcoming's list, and which day the list is at. */
class UpcomingDaysTest {
    private val model = StripFixture.upcoming

    // @feature:views.upcoming
    @Test
    fun a_day_without_tasks_goes_where_the_core_says_or_before_later() {
        assertEquals(
            listOf("pinned", "day:2026-12-16", "day:2026-12-17", "day:2026-12-18", "later"),
            model.withDay("2026-12-17").parts.map { it.key },
        )
        assertEquals(
            listOf("pinned", "day:2026-12-16", "day:2026-12-18", "day:2026-12-29", "later"),
            model.withDay("2026-12-29").parts.map { it.key },
        )
        assertSame(model, model.withDay("2026-12-16"))
    }

    // @feature:views.upcoming
    @Test
    fun the_added_heading_isnt_one_of_the_cores_items() {
        val at = model.copy(count = 59, parts = model.parts.runningFold(0 to model.parts[0]) { (sum, _), p -> sum + 1 + p.rows.size to p.copy(at = sum + 1) }.drop(1).map { it.second })
        val more = at.withDay("2026-12-17")
        val later = { m: UpcomingModel -> headStarts(m).first { it.second == "later" }.first }
        assertEquals(later(at) + 2, later(more))
        assertEquals(coreRange(at, later(at) + 1, later(at) + 5), coreRange(more, later(more) + 1, later(more) + 5))
        assertTrue(coreRange(more, later(more) + 1, later(more) + 5) != null)
    }

    // @feature:views.upcoming
    @Test
    fun a_day_is_at_its_heading_and_one_beyond_the_week_at_later() {
        val starts = headStarts(model).associate { it.second to it.first }
        assertEquals(starts["day:2026-12-18"], placeOf(model, "2026-12-18"))
        assertEquals(0, placeOf(model, "2026-12-15"))
        assertEquals(starts["later"], placeOf(model, "2027-01-05"))
    }

    // @feature:views.upcoming
    @Test
    fun the_completed_chip_moves_every_place_one_down() {
        val chip = model.copy(doneCount = 1)
        for (date in listOf("2026-12-18", "2026-12-17", "2027-01-05")) assertEquals(date, placeOf(model, date)?.plus(1), placeOf(chip, date))
    }

    // @feature:views.upcoming
    @Test
    fun an_items_key_names_its_day() {
        val today = "2026-12-15"
        assertEquals("2026-12-17", dayOf("schedule:2026-12-17", today))
        assertEquals("2026-12-18", dayOf("gap:day:2026-12-18", today))
        assertEquals("2026-12-18", dayOf("day:2026-12-18/abc", today))
        // The Schedule ends the view, after the groups (6zRmgfRH): no day of its own.
        assertNull(dayOf("head:schedule", today))
        assertEquals(today, dayOf("head:overdue", today))
        assertNull(dayOf("later/abc", today))
        assertNull(dayOf("head:noDate", today))
    }
}
