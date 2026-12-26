package com.ensydo.nativeapp.capture

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import com.ensydo.app.QuickAddActivity
import com.ensydo.nativeapp.reminders.ReminderActions
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** The quick-add notification: on by default, silent, staying, with a New task reply field. */
@RunWith(RobolectricTestRunner::class)
class QuickAddNoticeTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val nm get() = c.getSystemService(NotificationManager::class.java)

    @Before
    fun signIn() {
        QuickAddNotice.signedIn = { true }
    }

    @After
    fun signOut() {
        QuickAddNotice.signedIn = { com.ensydo.nativeapp.core.DeviceKeys(it).session() != null }
        c.getSharedPreferences("ensydo-quick-add", Context.MODE_PRIVATE).edit().clear().commit()
    }

    private fun shown() = nm.activeNotifications.any { it.id == QuickAddNotice.ID }

    private fun question() = nm.activeNotifications.firstOrNull { it.id == QuickAddNotice.QUESTION_ID }?.notification

    private fun receive(action: String, text: String? = null) = off { QuickAddReceiver.handle(c, action, text) }

    // @feature:capture.quick-add-notification
    @Test
    fun itStaysSilentWithAReplyField() {
        assertTrue(QuickAddNotice.on(c))
        val n = QuickAddNotice.build(c)
        assertTrue(n.flags and Notification.FLAG_ONGOING_EVENT != 0)
        assertEquals("Ensydo · Today", n.extras.getCharSequence(Notification.EXTRA_TITLE))
        assertEquals("New task in the Inbox", n.extras.getCharSequence(Notification.EXTRA_TEXT))
        assertEquals(listOf("New task", "Quick add", "Speak"), n.actions.map { it.title.toString() })
        val reply = n.actions.first()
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
        nm.notify(QuickAddNotice.ID, QuickAddNotice.build(c))
        QuickAddNotice.signedIn = { false }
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
            override fun add(title: String, until: Long): Boolean? {
                added += title
                return true
            }
        }
        try {
            var wrote: Boolean? = false
            off { wrote = ReminderActions.add(c, "Call Anna tomorrow") }
            assertEquals(true, wrote)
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

    // @feature:capture.quick-add-notification
    @Test
    fun itsLineIsTodaysCountFromTheCoreWhileItsToday() {
        val now = 1_000L
        assertNull(QuickAddNotice.todayCount(c, now))
        assertEquals(
            TodayCount(3, 5_000),
            TodayCount.parse(JSONObject("""{"screen":"todayCount","count":3,"nextDayAt":5000}""")),
        )
        assertNull(TodayCount.parse(JSONObject("""{"screen":"loading"}""")))
        off { QuickAddNotice.counted(c, TodayCount(3, 5_000)) }
        assertEquals(TodayCount(3, 5_000), QuickAddNotice.todayCount(c, now))
        assertEquals("3 tasks today", QuickAddNotice.line(c, false, TodayCount(3, 5_000)))
        assertEquals("1 task today", QuickAddNotice.line(c, false, TodayCount(1, 5_000)))
        assertEquals("Nothing due today", QuickAddNotice.line(c, false, TodayCount(0, 5_000)))
        // The core's day is over: no count until it says the next one.
        assertNull(QuickAddNotice.todayCount(c, 5_000))
        assertEquals("New task in the Inbox", QuickAddNotice.line(c, false, null))
        assertEquals("Couldn’t save it. Try again.", QuickAddNotice.line(c, true, TodayCount(3, 5_000)))
        // Posted with it.
        off { QuickAddNotice.counted(c, TodayCount(2, Long.MAX_VALUE - 1)) }
        val n = nm.activeNotifications.single { it.id == QuickAddNotice.ID }.notification
        assertEquals("2 tasks today", n.extras.getCharSequence(Notification.EXTRA_TEXT))
        val tap = org.robolectric.Shadows.shadowOf(n.contentIntent).savedIntent
        assertEquals("https://app.ensydo.com/today", (OldIntents.take(tap) as OldIntents.Link).url)
        // Locked: the title only.
        assertEquals(Notification.VISIBILITY_PRIVATE, n.visibility)
        assertNull(n.publicVersion.extras.getCharSequence(Notification.EXTRA_TEXT))
    }

    // @feature:capture.quick-add-notification
    @Test
    fun quickAddAndSpeakOpenTheCardOverOtherApps() {
        val n = QuickAddNotice.build(c)
        val quick: Intent = shadowOf(n.actions[1].actionIntent).savedIntent
        assertEquals(QuickAddActivity::class.java.name, quick.component?.className)
        assertNull(quick.action)
        // Speak saves what it hears by itself: through the component no other app can start.
        val speak: Intent = shadowOf(n.actions[2].actionIntent).savedIntent
        assertEquals(QuickAddActivity.HANDS_FREE, speak.component?.className)
        assertEquals(QuickAddActivity.ACTION_SPEAK, speak.action)
        assertTrue(speak.getBooleanExtra(QuickAddActivity.EXTRA_HANDS_FREE, false))
    }

    // @feature:capture.quick-add-notification
    @Test
    fun theThirdSwipeAsksAndShowAgainKeepsIt() {
        off { QuickAddNotice.refresh(c) }
        assertTrue(shown())
        // Swiped away twice: back at once.
        repeat(QuickAddNotice.FREE_SWIPES) {
            nm.cancel(QuickAddNotice.ID)
            receive(QuickAddNotice.DISMISSED)
            assertTrue(shown())
            assertNull(question())
        }
        // The third: the question in its place.
        nm.cancel(QuickAddNotice.ID)
        receive(QuickAddNotice.DISMISSED)
        assertFalse(shown())
        val q = question()!!
        assertEquals("Keep the “Ensydo · Today” notification?", q.extras.getCharSequence(Notification.EXTRA_TITLE))
        assertEquals(listOf("Show again", "Hide 30 min", "Turn off"), q.actions.map { it.title.toString() })
        // Show again: back, and from now on a swipe only brings it back.
        receive(QuickAddNotice.SHOW)
        assertTrue(shown())
        assertNull(question())
        repeat(5) {
            nm.cancel(QuickAddNotice.ID)
            receive(QuickAddNotice.DISMISSED)
            assertTrue(shown())
            assertNull(question())
        }
    }

    // @feature:capture.quick-add-notification
    @Test
    fun hideHidesItForHalfAnHourOnEachSwipe() {
        off { QuickAddNotice.refresh(c) }
        repeat(QuickAddNotice.FREE_SWIPES + 1) { receive(QuickAddNotice.DISMISSED) }
        receive(QuickAddNotice.SNOOZE)
        assertFalse(shown())
        assertNull(question())
        assertTrue(QuickAddNotice.snoozedUntil(c) > System.currentTimeMillis())
        assertTrue(QuickAddNotice.hides(c))
        // The alarm that brings it back.
        val am = shadowOf(c.getSystemService(android.app.AlarmManager::class.java))
        assertTrue(am.scheduledAlarms.isNotEmpty())
        // Back once the 30 minutes are over.
        c.getSharedPreferences("ensydo-quick-add", Context.MODE_PRIVATE).edit().putLong("snoozedUntil", 1).commit()
        receive(QuickAddNotice.WAKE)
        assertTrue(shown())
        // The next swipe hides it again, without asking.
        receive(QuickAddNotice.DISMISSED)
        assertFalse(shown())
        assertNull(question())
    }

    // @feature:capture.quick-add-notification
    @Test
    fun turnOffIsTheSettingWithAnUndo() {
        off { QuickAddNotice.refresh(c) }
        repeat(QuickAddNotice.FREE_SWIPES + 1) { receive(QuickAddNotice.DISMISSED) }
        receive(QuickAddNotice.TURN_OFF)
        assertFalse(QuickAddNotice.on(c))
        assertFalse(shown())
        val undo = question()!!
        assertEquals("“Ensydo · Today” turned off", undo.extras.getCharSequence(Notification.EXTRA_TITLE))
        assertEquals("Undo", undo.actions.single().title.toString())
        receive(QuickAddNotice.UNDO)
        assertTrue(QuickAddNotice.on(c))
        assertTrue(shown())
        assertNull(question())
    }

    // @feature:capture.quick-add-notification
    @Test
    fun theQuestionSwipedAwayIsNoAnswer() {
        off { QuickAddNotice.refresh(c) }
        repeat(QuickAddNotice.FREE_SWIPES + 1) { receive(QuickAddNotice.DISMISSED) }
        receive(QuickAddNotice.QUESTION_DISMISSED)
        // Hidden for now, and no answer kept: three swipes again before it asks.
        assertFalse(shown())
        assertFalse(QuickAddNotice.kept(c) || QuickAddNotice.hides(c))
        assertFalse(QuickAddNotice.asking(c))
        c.getSharedPreferences("ensydo-quick-add", Context.MODE_PRIVATE).edit().putLong("snoozedUntil", 1).commit()
        receive(QuickAddNotice.WAKE)
        repeat(QuickAddNotice.FREE_SWIPES) { receive(QuickAddNotice.DISMISSED) }
        assertTrue(shown())
        assertNull(question())
    }

    private fun line() = nm.activeNotifications.first { it.id == QuickAddNotice.ID }.notification.extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()

    /** Told as failed only when it wasn't written: one whose end didn't come may be, and isn't typed twice (YAFjltcK). */
    // @feature:capture.quick-add-notification
    @Test
    fun failedOnlyWhenItWasntWritten() {
        var told: Boolean? = null
        ReminderActions.live = object : ReminderActions.Live {
            override fun reminder(event: JSONObject) = Unit
            override fun add(title: String, until: Long): Boolean? = told
        }
        val failed = c.getString(com.ensydo.nativeapp.R.string.quick_add_failed)
        try {
            receive(QuickAddNotice.ADD, "Call Anna")
            assertFalse(line() == failed)
            told = false
            receive(QuickAddNotice.ADD, "Call Anna")
            assertEquals(failed, line())
            told = true
            receive(QuickAddNotice.ADD, "Call Anna")
            assertFalse(line() == failed)
        } finally {
            ReminderActions.live = null
        }
    }

    /** Off the main thread, as the receiver runs it. */
    private fun off(run: () -> Unit) {
        Thread { run() }.apply { start() }.join()
    }
}
