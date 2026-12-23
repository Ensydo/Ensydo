package com.ensydo.nativeapp.capture

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.reminders.ReminderActions
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The quick-add notification: on by default, silent, staying, with a New task reply field. */
@RunWith(RobolectricTestRunner::class)
class QuickAddNoticeTest {
    private val c: Context = ApplicationProvider.getApplicationContext()

    // @feature:capture.quick-add-notification
    @Test
    fun itStaysSilentWithAReplyField() {
        assertTrue(QuickAddNotice.on(c))
        val n = QuickAddNotice.build(c)
        assertTrue(n.flags and Notification.FLAG_ONGOING_EVENT != 0)
        assertEquals("New task in the Inbox", n.extras.getCharSequence(Notification.EXTRA_TEXT))
        val reply = n.actions.single()
        assertEquals("New task", reply.title)
        assertEquals(QuickAddNotice.KEY_TEXT, reply.remoteInputs.single().resultKey)
        assertNotNull(reply.actionIntent)
        val ch = c.getSystemService(NotificationManager::class.java).getNotificationChannel(QuickAddNotice.CHANNEL)
        assertEquals(null, ch.sound)
        assertFalse(ch.shouldVibrate())
        // Not saved: it says so.
        assertEquals("Couldn’t save it. Try again.", QuickAddNotice.build(c, failed = true).extras.getCharSequence(Notification.EXTRA_TEXT))
    }

    // @feature:capture.quick-add-notification
    @Test
    fun offOrSignedOutItsGone() {
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.notify(QuickAddNotice.ID, QuickAddNotice.build(c))
        // Nobody signed in here: taken away.
        off { QuickAddNotice.refresh(c) }
        assertTrue(nm.activeNotifications.none { it.id == QuickAddNotice.ID })
        off { QuickAddNotice.set(c, false) }
        assertFalse(QuickAddNotice.on(c))
    }

    // @feature:capture.quick-add-notification
    @Test
    fun theTitleGoesToTheAppsCoreForTheInbox() {
        val added = mutableListOf<String>()
        ReminderActions.live = object : ReminderActions.Live {
            override fun reminder(event: JSONObject) = Unit
            override fun add(title: String) {
                added += title
            }
        }
        try {
            var wrote = false
            off { wrote = ReminderActions.add(c, "Call Anna tomorrow") }
            assertTrue(wrote)
            assertEquals(listOf("Call Anna tomorrow"), added)
        } finally {
            ReminderActions.live = null
        }
        // Without the app: the core's add, for the Inbox, the title read as typed.
        val e = ReminderActions.addEvent(" Call Anna tomorrow ", 7)
        assertEquals("add", e.getString("feature"))
        assertEquals("add", e.getString("event"))
        assertEquals("Call Anna tomorrow", e.getJSONObject("input").getString("text"))
        assertEquals(7, e.getJSONObject("input").getLong("now"))
        assertEquals("other", e.getJSONObject("from").getString("from"))
    }

    /** Off the main thread, as the receiver runs it. */
    private fun off(run: () -> Unit) {
        Thread { run() }.apply { start() }.join()
    }
}
