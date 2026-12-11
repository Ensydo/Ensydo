package com.ensydo.app

import android.content.Intent
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class TodayWidgetTest : AppTest() {

    private fun today(vararg rows: Pair<String, String>) {
        snapshot("today" to JSONArray(rows.map { (id, occ) -> JSONObject().put("id", id).put("title", id).put("occ", occ) }), "lists" to JSONArray())
    }

    private fun rows() = TodayWidget.rows(c).map { it.getString("id") }

    @Test
    fun aTickHidesThatOccurrenceOnly() {
        today("a" to "2026-10-20", "b" to "")
        Reminders.done(c, "a", "2026-10-21")
        assertEquals(listOf("a", "b"), rows())
        Reminders.done(c, "a", "2026-10-20")
        assertEquals(listOf("b"), rows())
    }

    @Test
    fun noRowsWhenLoggedOut() {
        assertEquals(emptyList<String>(), rows())
    }

    @Test
    fun theRowsFactoryShowsTheRows() {
        today("a" to "", "b" to "")
        val f = TodayWidgetService.Rows(c)
        f.onDataSetChanged()
        assertEquals(2, f.count)
        assertEquals("b".hashCode().toLong(), f.getItemId(1))
        assertEquals(7L, f.getItemId(7))
    }

    @Test
    fun aTickInTheWidgetQueuesDone() {
        today("a" to "2026-10-20")
        val tick = Intent(c, WidgetAction::class.java)
            .setAction(TodayWidget.TICK)
            .putExtra(Reminders.EXTRA_ITEM, "a")
            .putExtra(Reminders.EXTRA_OCC, "2026-10-20")
        Robolectric.buildActivity(WidgetAction::class.java, tick).setup()
        val until = System.currentTimeMillis() + 5000
        while (queued().isEmpty() && System.currentTimeMillis() < until) Thread.sleep(20)
        assertEquals("2026-10-20", queued().single().getString("occ"))
    }
}
