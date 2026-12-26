package com.ensydo.nativeapp.reminders

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.ui.ActivityFixtures
import com.ensydo.shared.Alarms
import com.ensydo.shared.Vault
import javax.crypto.KeyGenerator
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * The native app's reminders (9XB7nBy1): the core's alarms, kept sealed, show when due with
 * their buttons, each once, and the one exact alarm is armed for the next.
 */
@RunWith(RobolectricTestRunner::class)
class NoticesTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val nm get() = c.getSystemService(NotificationManager::class.java)
    private val am get() = shadowOf(c.getSystemService(AlarmManager::class.java))
    /** On the minute, as a floating reminder's time is (its wall clock has no seconds). */
    private val now get() = System.currentTimeMillis() / 60_000L * 60_000L
    private val minute = 60_000L
    private val hour = 60 * minute

    @Before
    fun setUp() {
        // Robolectric has no AndroidKeyStore: Vault seals with a software key here.
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        offMain {
            Notices.clear(c)
            // The last look was an hour ago (a first one looks back a minute only).
            AlarmBook.prefs(c).edit().putLong("since", now - hour).putString("sinceLocal", Alarms.wallClock(now - hour)).commit()
        }
    }

    /** The app's work is never on the main thread (OffMain): the test's isn't either. */
    private fun <T> offMain(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    private fun alarm(id: String, at: Long, source: String = "start", title: String = id, habit: Boolean = false, list: String? = "Work", inbox: Boolean = false) =
        JSONObject().put("id", id).put("at", at).put("source", source).put("occ", "2026-12-16")
            .put("local", if (source == "snooze") JSONObject.NULL else Alarms.wallClock(at))
            .put(
                "subject",
                JSONObject().put("title", title).put("habit", habit).put("listName", if (habit) JSONObject.NULL else (list ?: JSONObject.NULL)).put("inbox", inbox),
            )

    /** The core's alarms screen changed to [alarms] (and [nudges]): kept, then armed. */
    private fun alarms(vararg alarms: JSONObject, nudges: List<JSONObject> = emptyList()) = offMain {
        val screen = JSONObject().put("screen", "alarms").put("reminders", JSONArray(alarms.toList()))
            .put("nudges", JSONArray(nudges)).put("nextChangeAt", JSONObject.NULL)
        assertTrue(AlarmBook.save(c, screen.toString()))
        Notices.arm(c)
    }

    private fun shown() = shadowOf(nm).allNotifications

    private fun actions(n: Notification) = n.actions.orEmpty().map { it.title.toString() }

    /** The old app's "Notifications on this device", off: it came along, and stays off until it's turned on here. */
    @Test
    fun turnedOffOnThisPhoneNoneShowsUntilTheyreTurnedOn() {
        val notify = c.getSharedPreferences("ensydo-notify", 0)
        notify.edit().putBoolean("off", true).commit()
        try {
            alarms(alarm("t1", now - minute / 2), alarm("t2", now + hour))
            assertEquals(0, shown().size)
            assertEquals(0L, AlarmBook.prefs(c).getLong("nextAlarm", -1))
            assertEquals(false, offMain { NotifyAsk.allowed(c) })
            assertNull(offMain { Health.read(c) }.next)
            assertTrue(offMain { NotifyAsk.backOn(c) })
            // The next one is armed; what came while they were off isn't made up for.
            assertEquals(now + hour, AlarmBook.prefs(c).getLong("nextAlarm", -1))
            assertEquals(false, offMain { NotifyAsk.off(c) })
        } finally {
            notify.edit().clear().commit()
        }
    }

    @Test
    fun aTaskReminderShowsWithDoneAndTwoSnoozes() {
        alarms(alarm("t1", now - minute / 2, title = "Call Anna"))
        val n = shown().single()
        assertEquals("Call Anna", n.extras.getString(Notification.EXTRA_TITLE))
        assertEquals("Reminder", n.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        assertEquals("Work", n.extras.getCharSequence(Notification.EXTRA_SUB_TEXT).toString())
        assertEquals(listOf("Done", "Snooze 15 min", "Tomorrow morning"), actions(n))
        assertEquals(Alarms.CHANNEL, n.channelId)
        // On the lock screen, no title.
        assertEquals(Notification.VISIBILITY_PRIVATE, n.visibility)
        assertEquals("Reminder", n.publicVersion.extras.getString(Notification.EXTRA_TITLE))
    }

    @Test
    fun aRoutinesReminderHasOnlyDoneOnItsOwnChannel() {
        alarms(alarm("h1", now - minute / 2, source = "habit", title = "Read", habit = true))
        val n = shown().single()
        assertEquals(listOf("Done"), actions(n))
        assertEquals(Alarms.ROUTINES_CHANNEL, n.channelId)
        assertEquals("Routine", n.extras.getCharSequence(Notification.EXTRA_SUB_TEXT).toString())
    }

    @Test
    fun theInboxAndAnUntitledTaskHaveTheirWords() {
        alarms(alarm("t1", now - minute / 2, title = "", list = "", inbox = true))
        val n = shown().single()
        assertEquals("Untitled task", n.extras.getString(Notification.EXTRA_TITLE))
        assertEquals("Inbox", n.extras.getCharSequence(Notification.EXTRA_SUB_TEXT).toString())
    }

    /** The link a tap on [n] opens the app at, as MainActivity reads its intent. */
    private fun tapped(n: Notification) = (OldIntents.take(shadowOf(n.contentIntent).savedIntent) as? OldIntents.Link)?.url

    // @feature:reminders.notifications
    @Test
    fun aTapOpensWhatTheReminderIsAbout() {
        val task = "0b6d6a4e-7f0e-4a53-9a55-0c8f3a1b2c3d"
        alarms(alarm(task, now - minute / 2), alarm("t2", now - minute / 2), alarm("h1", now - minute / 2, source = "habit", habit = true))
        assertEquals(
            setOf("https://app.ensydo.com/t/$task", "https://app.ensydo.com/t/t2", "https://app.ensydo.com/routines"),
            shown().map(::tapped).toSet(),
        )
    }

    @Test
    fun routinesDueInTheSameMinuteShowAsOne() {
        val at = now / minute * minute
        alarms(
            alarm("h1", at, source = "habit", title = "Read", habit = true),
            alarm("h2", at, source = "habit", title = "Walk", habit = true),
        )
        val n = shown().single()
        assertEquals("2 routines to do", n.extras.getString(Notification.EXTRA_TITLE))
        assertEquals("Read, Walk", n.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        assertEquals("https://app.ensydo.com/routines", tapped(n))
    }

    /** What a tap on [n] marks seen, as MainActivity takes it off its intent. */
    private fun seenByTap(n: Notification): Pair<List<String>, Long>? = TapSeen.take(shadowOf(n.contentIntent).savedIntent, now)?.let { e ->
        assertEquals("reminder seen", e.getString("feature") + " " + e.getString("event"))
        (0 until e.getJSONArray("ids").length()).map { e.getJSONArray("ids").getString(it) } to e.getLong("at")
    }

    /** Tapped is seen, as swiped away: the other devices drop theirs (3L8uZLdF). */
    // @feature:reminders.notifications @feature:habits.reminders
    @Test
    fun aTapSeesTheReminderOnce() {
        val at = now / minute * minute
        alarms(alarm("t1", at - minute))
        val n = shown().single()
        assertEquals(listOf("t1") to at - minute, seenByTap(n))
        // Taken off the intent: a rotation doesn't send it again.
        assertNull(seenByTap(n))
        alarms(alarm("h1", at, source = "habit", habit = true), alarm("h2", at, source = "habit", habit = true))
        assertEquals(listOf("h1", "h2") to at, seenByTap(shown().single { it.channelId == Alarms.ROUTINES_CHANNEL }))
    }

    /** Recents hands the first intent over again: that's no tap. */
    @Test
    fun recentsSeesNothing() {
        val i = TapSeen.reminders(Intent(), listOf("t1"), now).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
        assertNull(TapSeen.take(i, now))
    }

    @Test
    fun eachShowsOnceAndTheAlarmIsForTheNext() {
        val next = now + 2 * hour
        alarms(alarm("due", now - minute / 2), alarm("later", now + 5 * hour), alarm("next", next))
        assertEquals(1, shown().size)
        assertEquals(next, am.peekNextScheduledAlarm()!!.triggerAtMs)
        // The core's alarms again (another write): nothing shows twice.
        alarms(alarm("due", now - minute / 2), alarm("next", next))
        assertEquals(1, shown().size)
        // None left: no alarm.
        alarms()
        assertNull(am.peekNextScheduledAlarm())
    }

    /** A morning's overdue nudge, as the core's alarms screen has it. */
    private fun nudge(at: Long, tasks: Int, titles: List<String>, routines: List<JSONObject> = emptyList()) =
        JSONObject().put("at", at).put("date", Alarms.wallClock(at).take(10)).put("local", Alarms.wallClock(at))
            .put("tasks", tasks).put("titles", JSONArray(titles)).put("routines", JSONArray(routines))

    // @feature:reminders.overdue-digest
    @Test
    fun theOverdueNudgeSaysWhatsOverdueWithoutButtons() {
        alarms(
            nudges = listOf(
                nudge(
                    now - minute / 2,
                    6,
                    listOf("Pay rent", "", "Call Bo", "Vet"),
                    listOf(JSONObject().put("name", "Water plants").put("why", "due").put("days", 3)),
                ),
            ),
        )
        val n = shown().single()
        assertEquals("6 overdue, 1 routine behind", n.extras.getString(Notification.EXTRA_TITLE))
        val lines = n.extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)!!.map { it.toString() }
        assertEquals(listOf("Pay rent · Untitled task · Call Bo · Vet · +2 more", "Water plants: due 3 days ago"), lines)
        assertEquals(emptyList<String>(), actions(n))
        assertEquals("Overdue tasks", n.publicVersion.extras.getString(Notification.EXTRA_TITLE))
        assertEquals("https://app.ensydo.com/today", tapped(n))
    }

    // @feature:reminders.overdue-digest
    @Test
    fun theNextNudgeArmsTheAlarm() {
        val tomorrow = now + 20 * hour
        alarms(nudges = listOf(nudge(tomorrow, 1, listOf("Pay rent"))))
        assertEquals(0, shown().size)
        assertEquals(tomorrow, am.peekNextScheduledAlarm()!!.triggerAtMs)
    }

    @Test
    fun aMissedRoutineInTheNudgeIsSaidSo() {
        val o = Overdue(0, emptyList(), listOf(Behind("", "missed", 1)))
        assertEquals("1 routine behind" to listOf("Untitled task: missed 1 time in a row"), Notices.nudgeText(c.resources, o))
        assertNull(Notices.nudgeText(c.resources, Overdue(0, emptyList(), emptyList())))
    }

    @Test
    fun missedForLongIsNotShown() {
        alarms(alarm("old", now - 13 * hour))
        assertEquals(0, shown().size)
    }

    @Test
    fun theAlarmFiringShowsWhatsDueWithoutTheCore() {
        alarms(alarm("soon", now + hour))
        assertEquals(0, shown().size)
        // An hour on (as if the alarm went off): the receiver arms from what was kept.
        offMain {
            AlarmBook.prefs(c).edit().putLong("since", now - 2 * hour).putString("sinceLocal", Alarms.wallClock(now - 2 * hour)).commit()
            AlarmBook.save(c, JSONObject().put("screen", "alarms").put("reminders", JSONArray().put(alarm("soon", now - minute / 2))).toString())
            AlarmReceiver.handle(c, Intent(AlarmReceiver.FIRE), AlarmReceiver.FIRE)
        }
        assertEquals("soon", shown().single().extras.getString(Notification.EXTRA_TITLE))
    }

    @Test
    fun whatsKeptIsSealed() {
        alarms(alarm("t1", now + hour, title = "Secret title"))
        val kept = AlarmBook.prefs(c).getString("list", null)!!
        assertTrue(Vault.isSealed(kept))
        assertTrue("Secret title" !in kept)
        assertEquals("Secret title", offMain { AlarmBook.load(c) }.single().title)
    }

    @Test
    fun signedOutLeavesNoReminderAndNoAlarm() {
        alarms(alarm("due", now - minute / 2), alarm("next", now + hour))
        offMain { Notices.clear(c) }
        assertEquals(0, nm.activeNotifications.size)
        assertNull(am.peekNextScheduledAlarm())
        assertEquals(emptyList<Alarm>(), offMain { AlarmBook.load(c) })
    }

    @Test
    fun signedOutLeavesNoNewsAboutOthersAndTheAwayCountStartsOver() {
        val live = ActivityFixtures.notice("a", "completed", "Shop")
        val late = ActivityFixtures.notice("b", "completed", "Cook dinner").copy(live = false)
        offMain { ActivityNotices.post(c, listOf(live, late)) }
        assertEquals(2, nm.activeNotifications.size)
        offMain { Notices.clear(c) }
        assertEquals(0, nm.activeNotifications.size)
        assertTrue(c.getSharedPreferences("ensydo-activity", Context.MODE_PRIVATE).all.isEmpty())
    }
}
