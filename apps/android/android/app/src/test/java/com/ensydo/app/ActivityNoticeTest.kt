package com.ensydo.app

import android.app.Notification
import android.app.NotificationManager
import android.os.Looper
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import java.time.Duration

@RunWith(RobolectricTestRunner::class)
class ActivityNoticeTest : AppTest() {

    private val nm get() = c.getSystemService(NotificationManager::class.java)

    @Test
    fun showsOnePerKeyAndOpensTheTask() {
        ActivityNotice.show(c, "task:t1", "Anna commented", "first", "t1")
        ActivityNotice.show(c, "task:t1", "Anna commented", "second", "t1")
        ActivityNotice.show(c, "list:l1", "Ben joined Groceries", null, null)
        val all = shadowOf(nm).allNotifications.filter { it.flags and Notification.FLAG_GROUP_SUMMARY == 0 }
        assertEquals(2, all.size)
        val comment = all.single { it.extras.getString(Notification.EXTRA_TITLE) == "Anna commented" }
        // A burst shows as its latest.
        assertEquals("second", comment.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        assertEquals("activity", comment.channelId)
        assertEquals("t1", shadowOf(comment.contentIntent).savedIntent.getStringExtra(MainActivity.EXTRA_TASK))
        val joined = all.single { it.extras.getString(Notification.EXTRA_TITLE) == "Ben joined Groceries" }
        assertNull(joined.extras.getCharSequence(Notification.EXTRA_TEXT))
        assertNull(shadowOf(joined.contentIntent).savedIntent.getStringExtra(MainActivity.EXTRA_TASK))
    }

    @Test
    fun theLockScreenShowsNoTaskText() {
        ActivityNotice.show(c, "task:t1", "Anna commented on Buy milk", "see you there", "t1")
        val n = shadowOf(nm).allNotifications.single { it.channelId == "activity" }
        assertEquals(Notification.VISIBILITY_PRIVATE, n.visibility)
        assertEquals("New activity", n.publicVersion.extras.getString(Notification.EXTRA_TITLE))
        assertNull(n.publicVersion.extras.getCharSequence(Notification.EXTRA_TEXT))
    }

    @Test
    fun channelNameFollowsTheAppsLanguage() {
        snapshot("locale" to "de")
        ActivityNotice.show(c, "k", "t", "b", null)
        val ch = nm.getNotificationChannel("activity")
        assertEquals("Aktivität in geteilten Listen", ch.name.toString())
    }

    @Test
    fun quickAddStaysTheNewestAfterANotice() {
        snapshot("lists" to JSONArray())
        QuickAdd.setNotification(c, true)
        val before = bar().`when`
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMinutes(2))
        ActivityNotice.show(c, "task:t1", "Anna commented", "hi", "t1")
        val notice = shadowOf(nm).allNotifications.single { it.channelId == "activity" }
        // Same importance, so Android ranks the newer `when` first: the bar has to be at least as new.
        assertTrue(bar().`when` > before)
        assertTrue(bar().`when` >= notice.`when`)
    }

    @Test
    fun noQuickAddWhenItsOff() {
        snapshot("lists" to JSONArray())
        QuickAdd.setNotification(c, false)
        ActivityNotice.show(c, "task:t1", "Anna commented", "hi", "t1")
        assertEquals(0, shadowOf(nm).allNotifications.count { it.channelId == "quick-add-2" })
    }

    private fun bar() = shadowOf(nm).allNotifications.single { it.channelId == "quick-add-2" }
}
