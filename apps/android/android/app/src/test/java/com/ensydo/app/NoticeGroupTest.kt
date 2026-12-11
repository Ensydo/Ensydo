package com.ensydo.app

import android.app.Notification
import android.app.NotificationManager
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

/** One stack for reminders, activity, problems and backup results; the quick-add bar apart (JIiQEx9c). */
@RunWith(RobolectricTestRunner::class)
class NoticeGroupTest : AppTest() {

    private val nm get() = c.getSystemService(NotificationManager::class.java)
    private val now get() = System.currentTimeMillis()

    private fun all() = shadowOf(nm).allNotifications
    private fun summaries() = all().filter { it.flags and Notification.FLAG_GROUP_SUMMARY != 0 }
    private fun children() = all().filter { it.flags and Notification.FLAG_GROUP_SUMMARY == 0 && it.channelId != "quick-add-2" }
    private fun summaryText() = summaries().single().extras.getCharSequence(Notification.EXTRA_TEXT).toString()

    private fun aReminder(id: String) {
        val r = JSONObject().put("id", id).put("at", now - 30_000).put("local", "").put("floating", false)
            .put("title", "Call Anna").put("body", "").put("habit", false).put("occ", "")
        snapshot("reminders" to JSONArray().put(r), "lists" to JSONArray(), "today" to JSONArray())
        Reminders.arm(c)
    }

    @Test
    fun aReminderAndAnActivityStackInOneGroupWithOneSummary() {
        aReminder("a")
        // Later, so it's the newest (posted in the same instant, either could lead).
        ShadowSystemClock.advanceBy(Duration.ofSeconds(5))
        ActivityNotice.show(c, "task:t1", "Anna commented", "hi", "t1")
        assertEquals(2, children().size)
        assertTrue(children().all { it.group == NoticeGroup.GROUP })
        val summary = summaries().single()
        assertEquals(NoticeGroup.GROUP, summary.group)
        // The newest notice's title, "+1" for the other (pdCvJv0l, the user's 1A 2A): no count.
        assertEquals("Anna commented +1", summaryText())
        // On the reminders channel, so the stack ranks above the quick-add bar.
        assertEquals(Reminders.CHANNEL, summary.channelId)
    }

    @Test
    fun cancellingBothTakesTheSummaryAlong() {
        QuickAdd.setNotification(c, false)
        aReminder("a")
        ActivityNotice.show(c, "task:t1", "Anna commented", "hi", "t1")
        Reminders.dismiss(c, "a")
        assertEquals("Anna commented", summaryText())
        ActivityNotice.cancel(c, listOf("task:t1"))
        assertEquals(0, all().size)
    }

    @Test
    fun newChildrenAlertTheSummaryNever() {
        aReminder("a")
        ActivityNotice.show(c, "task:t1", "Anna commented", "hi", "t1")
        for (n in children()) {
            assertEquals(Notification.GROUP_ALERT_CHILDREN, n.groupAlertBehavior)
            assertEquals(0, n.flags and Notification.FLAG_ONLY_ALERT_ONCE)
        }
        val summary = summaries().single()
        assertEquals(Notification.GROUP_ALERT_CHILDREN, summary.groupAlertBehavior)
        assertTrue(summary.flags and Notification.FLAG_ONLY_ALERT_ONCE != 0)
    }

    @Test
    fun problemsAndBackupResultsJoinTheStack() {
        snapshot("lists" to JSONArray(), "today" to JSONArray())
        Watchdog.signedOut(c, true)
        ShadowSystemClock.advanceBy(Duration.ofSeconds(5))
        BackupNotice.finish(c, null, false)
        assertEquals(2, children().size)
        assertTrue(children().all { it.group == NoticeGroup.GROUP })
        assertEquals("Backup failed +1", summaryText())

        Watchdog.signedOut(c, false)
        assertEquals("Backup failed", summaryText())
    }

    @Test
    fun theQuickAddBarStaysApart() {
        snapshot("lists" to JSONArray())
        QuickAdd.setNotification(c, true)
        ActivityNotice.show(c, "task:t1", "Anna commented", "hi", "t1")
        val bar = all().single { it.channelId == "quick-add-2" }
        assertEquals(null, bar.group)
        assertEquals("Anna commented", summaryText())
    }

    @Test
    fun theSummarySaysTheNewestNoticesTitleAndHowManyMore() {
        snapshot("lists" to JSONArray())
        ActivityNotice.show(c, "task:t1", "Anna commented", "hi", "t1")
        ShadowSystemClock.advanceBy(Duration.ofSeconds(5))
        ActivityNotice.show(c, "task:t2", "Ben assigned you", "Buy milk", "t2")
        assertEquals("Ben assigned you +1", summaryText())
        ShadowSystemClock.advanceBy(Duration.ofSeconds(5))
        ActivityNotice.show(c, "task:t3", "Cleo completed Pack", "", "t3")
        assertEquals("Cleo completed Pack +2", summaryText())
        // The newest goes: the one before it leads.
        ActivityNotice.cancel(c, listOf("task:t3"))
        assertEquals("Ben assigned you +1", summaryText())
    }

    @Test
    fun tappingTheSummaryOpensUpdatesForYou() {
        snapshot("lists" to JSONArray())
        ActivityNotice.show(c, "task:t1", "Anna commented", "hi", "t1")
        val intent = shadowOf(summaries().single().contentIntent).savedIntent
        assertEquals(MainActivity::class.java.name, intent.component!!.className)
        val req = MainActivity.openRequest(intent)!!
        assertEquals("updates", req.getString("view"))
        assertFalse(req.has("task"))
    }
}
