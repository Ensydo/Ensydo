package com.ensydo.app

import android.content.Intent
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ReminderReceiverTest : AppTest() {

    @Test
    fun doneButton() {
        ReminderReceiver.handle(c, Intent(ReminderReceiver.DONE).putExtra(Reminders.EXTRA_ITEM, "a").putExtra(Reminders.EXTRA_OCC, "2026-10-20"), ReminderReceiver.DONE)
        val q = queued().single()
        assertEquals("done", q.getString("type"))
        assertEquals("2026-10-20", q.getString("occ"))
        assertTrue(Reminders.isDone(c, "a", "2026-10-20"))
    }

    @Test
    fun snoozeButton() {
        ReminderReceiver.handle(c, Intent(ReminderReceiver.SNOOZE).putExtra(Reminders.EXTRA_ITEM, "a").putExtra("title", "Call"), ReminderReceiver.SNOOZE)
        assertEquals("snooze", queued().single().getString("type"))
        assertEquals("Call", Reminders.next(c)!!.title)
    }

    @Test
    fun aButtonWithoutItemDoesNothing() {
        ReminderReceiver.handle(c, Intent(ReminderReceiver.DONE), ReminderReceiver.DONE)
        assertEquals(0, queued().size)
    }

    @Test
    fun aRestartArmsAgain() {
        snapshot("reminders" to JSONArray(), "today" to JSONArray())
        Store.prefs(c).edit().remove("workVersion").apply()
        ReminderReceiver.handle(c, Intent(Intent.ACTION_BOOT_COMPLETED), Intent.ACTION_BOOT_COMPLETED)
        assertEquals(2, Store.prefs(c).getInt("workVersion", 0))
    }
}
