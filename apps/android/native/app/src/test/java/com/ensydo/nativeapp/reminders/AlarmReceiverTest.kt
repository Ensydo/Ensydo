package com.ensydo.nativeapp.reminders

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** A reminder's buttons send the core's `reminder` events (`features/reminder.rs`), nothing worked out here. */
@RunWith(RobolectricTestRunner::class)
class AlarmReceiverTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val sent = mutableListOf<JSONObject>()

    @Before
    fun setUp() {
        // The app's core is open: the buttons go there.
        ReminderActions.live = object : ReminderActions.Live {
            override fun reminder(event: JSONObject) {
                sent += event
            }
        }
    }

    @After
    fun tearDown() {
        ReminderActions.live = null
    }

    private fun alarm(id: String, habit: Boolean = false) = Alarm(id, 0L, "2026-12-16T09:00", if (habit) "habit" else "start", "2026-12-16", id, habit, null, false)

    /** Taps [pi] as the notification would, and runs what the receiver then does. */
    private fun tap(pi: android.app.PendingIntent) {
        val intent = shadowOf(pi).savedIntent
        Thread { AlarmReceiver.handle(c, intent, intent.action!!) }.apply { start() }.join()
    }

    @Test
    fun doneSendsTheOccurrenceItWasFor() {
        tap(AlarmReceiver.done(c, alarm("t1"), 1))
        val e = sent.single()
        assertEquals("reminder", e.getString("feature"))
        assertEquals("done", e.getString("event"))
        assertEquals("t1", e.getString("id"))
        assertEquals("2026-12-16", e.getString("occ"))
    }

    @Test
    fun snoozeSaysHowLongTheCoreWorksOutWhen() {
        tap(AlarmReceiver.snooze(c, alarm("t1"), "short", 1))
        tap(AlarmReceiver.snooze(c, alarm("t1"), "morning", 1))
        assertEquals(listOf("snooze", "snooze"), sent.map { it.getString("event") })
        assertEquals(listOf("short", "morning"), sent.map { it.getString("until") })
        // Seen up to the reminder's own time, not this phone's clock (8O5Exzuz).
        assertEquals(List(2) { alarm("t1").at }, sent.map { it.getLong("at") })
        // Each button its own intent: the morning's doesn't overwrite the short one's.
        assertEquals(2, sent.map { it.getString("until") }.toSet().size)
    }

    // @feature:reminders.ask-until-done
    @Test
    fun oneThatKeepsAskingIsPutOffAnHour() {
        tap(AlarmReceiver.snooze(c, alarm("t1"), "hour", 1))
        assertEquals("hour", sent.single().getString("until"))
    }

    /** The session ended, its reminders ring on: no core can set one again, so a Snooze leaves it there; a Done waits for the log-in. */
    @Test
    fun withoutASessionASnoozeLeavesItAndADoneWaits() {
        ReminderActions.live = null
        val nm = c.getSystemService(android.app.NotificationManager::class.java)
        nm.createNotificationChannel(android.app.NotificationChannel("t", "t", android.app.NotificationManager.IMPORTANCE_LOW))
        nm.notify(Notices.TAG_ONE, Notices.notificationId("t1"), android.app.Notification.Builder(c, "t").setSmallIcon(android.R.drawable.ic_dialog_info).setGroup(NoticeGroup.GROUP).build())
        fun pending(): List<PendingActions.Entry> {
            var all = emptyList<PendingActions.Entry>()
            Thread { all = PendingActions.all(c) }.apply { start() }.join()
            return all
        }
        tap(AlarmReceiver.snooze(c, alarm("t1"), "short", 1))
        assertEquals(1, nm.activeNotifications.size)
        assertEquals(0, pending().size)
        tap(AlarmReceiver.done(c, alarm("t1"), 1))
        assertEquals(0, nm.activeNotifications.size)
        assertEquals(listOf("done"), pending().map { it.event.getString("event") })
        Thread { PendingActions.clear(c) }.apply { start() }.join()
    }

    @Test
    fun swipingAwaySeesEachOfIt() {
        tap(AlarmReceiver.seen(c, listOf("h1", "h2"), 1_797_429_600_000L, 7))
        val e = sent.single()
        assertEquals("seen", e.getString("event"))
        assertEquals(listOf("h1", "h2"), (0 until e.getJSONArray("ids").length()).map { e.getJSONArray("ids").getString(it) })
        assertEquals(1_797_429_600_000L, e.getLong("at"))
    }
}
