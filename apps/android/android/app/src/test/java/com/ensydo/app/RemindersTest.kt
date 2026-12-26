package com.ensydo.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** Which reminders native code shows (snapshot.ts's SnapshotReminder: occ, left, every). */
@RunWith(RobolectricTestRunner::class)
class RemindersTest : AppTest() {

    private val nm get() = c.getSystemService(NotificationManager::class.java)
    private val now get() = System.currentTimeMillis()
    private val minute = 60_000L
    private val hour = 60 * minute

    private fun reminder(id: String, at: Long, occ: String = "", title: String = id, habit: Boolean = false, left: Int? = null, every: Boolean = false) =
        JSONObject()
            .put("id", id)
            .put("at", at)
            .put("local", "")
            .put("floating", false)
            .put("title", title)
            .put("body", "")
            .put("habit", habit)
            .put("occ", occ)
            .apply {
                if (left != null) put("left", left)
                if (every) put("every", true)
            }

    private fun reminders(vararg r: JSONObject) {
        snapshot("reminders" to JSONArray(r.toList()), "today" to JSONArray(), "lists" to JSONArray())
    }

    private fun entries() = Reminders.entries(c).map { "${it.id}@${it.occ}" }

    private fun shownReminders() = shadowOf(nm).allNotifications.filter { it.extras.getString(Reminders.EXTRA_ITEM) != null }

    // entries()

    @Test
    fun aRepeatingTaskRemindsOfItsFirstOccurrenceNotDoneHere() {
        reminders(reminder("a", now + hour, "2026-10-20"), reminder("a", now + 25 * hour, "2026-10-21"), reminder("b", now + 2 * hour))
        assertEquals(listOf("a@2026-10-20", "b@"), entries())

        Reminders.done(c, "a", "2026-10-20")
        assertEquals(listOf("a@2026-10-21", "b@"), entries())
        val q = queued().single()
        assertEquals("done", q.getString("type"))
        assertEquals("a", q.getString("itemId"))
        assertEquals("2026-10-20", q.getString("occ"))
    }

    @Test
    fun doneWithoutOccurrenceTakesTheCurrentOne() {
        reminders(reminder("a", now + hour, "2026-10-20"), reminder("a", now + 25 * hour, "2026-10-21"))
        Reminders.done(c, "a", null)
        assertEquals("2026-10-20", queued().single().getString("occ"))
        assertEquals(listOf("a@2026-10-21"), entries())
    }

    @Test
    fun anOnScheduleRepeatRemindsOfEveryOccurrenceNotDone() {
        reminders(reminder("a", now + hour, "2026-10-20", every = true), reminder("a", now + 25 * hour, "2026-10-21", every = true))
        assertEquals(listOf("a@2026-10-20", "a@2026-10-21"), entries())
        Reminders.done(c, "a", "2026-10-21")
        assertEquals(listOf("a@2026-10-20"), entries())
    }

    @Test
    fun aHabitRemindsUntilItsCheckInsAreDone() {
        reminders(reminder("h", now + hour, "2026-10-20", habit = true, left = 2), reminder("h", now + 25 * hour, "2026-10-21", habit = true))
        Reminders.done(c, "h", "2026-10-20")
        assertEquals(listOf("h@2026-10-20", "h@2026-10-21"), entries())
        Reminders.done(c, "h", "2026-10-20")
        assertEquals(listOf("h@2026-10-21"), entries())
    }

    @Test
    fun doneMarksStayUntilAppliedAndASnapshotWritten() {
        val r = reminder("a", now + hour, "2026-10-20")
        reminders(r)
        Reminders.done(c, "a", "2026-10-20")
        assertTrue(Reminders.isDone(c, "a", "2026-10-20"))

        // A snapshot while the entry still waits in the queue: the mark stays.
        reminders(r)
        assertTrue(Reminders.isDone(c, "a", "2026-10-20"))

        // Applied, but the snapshot still is the old one: the mark stays.
        Store.ack(c, JSONArray().put(queued().single().getString("qid")))
        assertTrue(Reminders.isDone(c, "a", "2026-10-20"))
        assertEquals(emptyList<String>(), entries())

        // The snapshot written after it shows the effect: the mark goes.
        reminders()
        assertFalse(Reminders.isDone(c, "a", "2026-10-20"))
    }

    @Test
    fun entriesWithoutIdOrTimeAreSkipped() {
        reminders(reminder("", now + hour), reminder("a", 0))
        assertEquals(emptyList<String>(), entries())
    }

    // arm()

    @Test
    fun aDueReminderShowsOnceInItsGroupWithDoneAndSnooze() {
        reminders(reminder("a", now - minute / 2, title = "Call Anna"))
        val n = shownReminders().single()
        assertEquals("Call Anna", n.extras.getString(Notification.EXTRA_TITLE))
        assertEquals(Reminders.GROUP, n.group)
        assertEquals(Notification.GROUP_ALERT_CHILDREN, n.groupAlertBehavior)
        assertEquals(listOf("Done", "Snooze 15 min", "Tomorrow 9:00 AM"), n.actions.map { it.title.toString() })
        val summary = shadowOf(nm).allNotifications.single { it.flags and Notification.FLAG_GROUP_SUMMARY != 0 }
        assertEquals(Notification.GROUP_ALERT_CHILDREN, summary.groupAlertBehavior)

        nm.cancelAll()
        Reminders.arm(c)
        assertEquals(0, shownReminders().size)
    }

    @Test
    fun theLockScreenShowsNoTaskText() {
        reminders(reminder("a", now - minute / 2, title = "Call Anna"))
        val n = shownReminders().single()
        assertEquals(Notification.VISIBILITY_PRIVATE, n.visibility)
        assertEquals("Reminder", n.publicVersion.extras.getString(Notification.EXTRA_TITLE))
        assertEquals(null, n.publicVersion.extras.getCharSequence(Notification.EXTRA_TEXT))
        assertEquals(0, n.publicVersion.actions?.size ?: 0)
    }

    @Test
    fun theLockScreenTextFollowsTheAppsLanguage() {
        snapshot("locale" to "de", "reminders" to JSONArray().put(reminder("a", now - minute / 2, title = "Anna anrufen")), "today" to JSONArray(), "lists" to JSONArray())
        assertEquals("Erinnerung", shownReminders().single().publicVersion.extras.getString(Notification.EXTRA_TITLE))
    }

    @Test
    fun aHabitHasNoSnooze() {
        reminders(reminder("h", now - minute / 2, habit = true))
        assertEquals(listOf("Done"), shownReminders().single().actions.map { it.title.toString() })
    }

    @Test
    fun remindersMissedForLongAreNotShown() {
        reminders(reminder("old", now - 13 * hour))
        assertEquals(0, shownReminders().size)
    }

    @Test
    fun theClockGoingBackDoesntSwallowReminders() {
        // The last check was "an hour from now": the clock was put back since.
        Store.prefs(c).edit()
            .putLong("since", now + hour)
            .putString("sinceLocal", SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.ROOT).format(Date(now + hour)))
            .apply()
        reminders(reminder("a", now - minute / 2))
        assertEquals("a", shownReminders().single().extras.getString(Reminders.EXTRA_ITEM))
    }

    @Test
    fun theAlarmIsArmedForTheNextReminder() {
        val next = now + 2 * hour
        reminders(reminder("later", now + 5 * hour), reminder("next", next))
        val alarm = shadowOf(c.getSystemService(AlarmManager::class.java)).peekNextScheduledAlarm()!!
        assertEquals(next, alarm.triggerAtMs)
        assertEquals("next", Reminders.next(c)!!.id)

        reminders()
        assertNull(Reminders.next(c))
    }

    @Test
    fun aFloatingReminderGoesByItsWallClockTime() {
        val inAnHour = (now + hour) / minute * minute
        val local = SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.ROOT).format(Date(inAnHour))
        // `at` as computed in another zone; the phone's zone decides.
        reminders(reminder("f", now - 3 * hour).put("floating", true).put("local", local))
        assertEquals(inAnHour, Reminders.next(c)!!.at)
        assertEquals(0, shownReminders().size)
    }

    @Test
    fun snoozeShowsItAgainIn15Minutes() {
        reminders(reminder("a", now - minute / 2, "2026-10-20"))
        assertEquals(1, shownReminders().size)
        val before = now
        Reminders.snooze(c, "a", "2026-10-20", "Call Anna", "")
        val after = now
        assertEquals(0, shownReminders().size)
        val q = queued().single()
        assertEquals("snooze", q.getString("type"))
        val until = q.getLong("until")
        assertTrue("snoozed until ${until - before} ms after", until in before + 15 * minute..after + 15 * minute)
        assertEquals(until, Reminders.next(c)!!.at)
    }

    @Test
    fun tomorrowSnoozesUntilNineTheNextMorning() {
        val due = now - minute / 2
        reminders(reminder("a", due, "2026-10-20"))
        val n = shownReminders().single()
        // The button's own intent: what a tap sends (ReminderReceiver), with the app killed too.
        val tap = shadowOf(n.actions[2].actionIntent).savedIntent
        assertEquals(ReminderReceiver.SNOOZE, tap.action)
        ReminderReceiver.handle(c, tap, tap.action!!)
        assertEquals(0, shownReminders().size)
        val until = queued().single().getLong("until")
        // Seen up to the reminder's own time (8O5Exzuz).
        assertEquals(due, queued().single().getLong("fireAt"))
        assertEquals(Reminders.morning(now), until)
        assertEquals(until, Reminders.next(c)!!.at)
        // Not the earliest alarm: the watchdog's may come first.
        val alarms = shadowOf(c.getSystemService(AlarmManager::class.java)).scheduledAlarms
        assertTrue(alarms.any { it.triggerAtMs == until })
    }

    @Test
    fun theOverdueNudgeHasNoButtonsAndOpensToday() {
        // snapshot.ts: the daily overdue nudge (DmxScquF), also a test reminder for older APKs
        reminders(reminder("overdue-nudge", now - minute / 2, "2026-10-20", title = "2 overdue").put("test", true).put("nudge", true))
        val n = shownReminders().single()
        assertEquals("2 overdue", n.extras.getString(Notification.EXTRA_TITLE))
        assertEquals(0, n.actions?.size ?: 0)
        assertNull(n.deleteIntent)
        val tap = shadowOf(n.contentIntent).savedIntent
        assertEquals("today", tap.getStringExtra(MainActivity.EXTRA_VIEW))
        assertNull(tap.getStringExtra(MainActivity.EXTRA_TASK))
        // Not a test in the health check's list of what fired
        val fired = Reminders.firedLog(c)
        assertFalse(fired.getJSONObject(fired.length() - 1).getBoolean("test"))
    }

    @Test
    fun theShortButtonSnoozes15Minutes() {
        reminders(reminder("a", now - minute / 2))
        val tap = shadowOf(shownReminders().single().actions[1].actionIntent).savedIntent
        val before = now
        ReminderReceiver.handle(c, tap, tap.action!!)
        assertTrue(queued().single().getLong("until") - before in 15 * minute..15 * minute + 5_000)
    }

    @Test
    fun aSnoozeKeepsNoTaskTextInPlainPrefs() {
        // A copy of the app's files shows no titles (Store.kt, docs/crypto-details.md).
        Reminders.snooze(c, "a", "", "Secret title", "Secret body")
        val raw = Store.prefs(c).getString("local", "")!!
        assertFalse("stored plain: $raw", raw.contains("Secret"))
        assertEquals("Secret title", Reminders.next(c)!!.title)
        assertEquals("Secret body", Reminders.next(c)!!.body)
    }

    @Test
    fun aPlainSnoozeFromBeforeIsStillReadAndSealedOnTheNextChange() {
        val old = JSONArray().put(
            JSONObject().put("id", "a").put("at", now + hour).put("title", "Old title").put("body", "")
                .put("habit", false).put("test", false).put("occ", "").put("every", false)
        )
        Store.prefs(c).edit().putString("local", old.toString()).commit()
        assertEquals("Old title", Reminders.next(c)!!.title)
        Reminders.test(c)
        assertFalse(Store.prefs(c).getString("local", "")!!.contains("Old title"))
        assertEquals(listOf("a", "test"), Reminders.entries(c).map { it.id }.sorted())
    }

    @Test
    fun doneFromTheNotificationArmsTheNextOccurrence() {
        // Today's fired and shows, and was snoozed; Done on it (x9r0Vqk6), the process killed
        // as it drops the snooze: tomorrow's alarm is armed and the Done queued all the same.
        val tomorrow = now + 24 * hour - minute
        reminders(reminder("a", now - minute, "2026-10-20"), reminder("a", tomorrow, "2026-10-21"))
        Reminders.arm(c)
        Reminders.snooze(c, "a", "2026-10-20", "a", "", Reminders.SNOOZE_SHORT)
        Reminders.killedHere = { throw IllegalStateException("killed") }
        try {
            Reminders.done(c, "a", "2026-10-20")
            fail("the kill")
        } catch (_: IllegalStateException) {
        } finally {
            Reminders.killedHere = {}
        }
        assertEquals(tomorrow, Store.prefs(c).getLong("nextAlarm", 0))
        assertEquals("done", queued().last().getString("type"))
        // The next start arms from what's stored: the same.
        Store.prefs(c).edit().remove("nextAlarm").commit()
        Reminders.arm(c)
        assertEquals(tomorrow, Store.prefs(c).getLong("nextAlarm", 0))
        assertEquals(listOf("a@2026-10-21"), entries())
    }

    @Test
    fun aDoneOccurrencesSnoozeGoesWithItsMark() {
        // Killed after the Done queued, before its snooze went: the snooze stays stored.
        val tomorrow = now + 24 * hour - minute
        reminders(reminder("a", now - minute, "2026-10-20"), reminder("a", tomorrow, "2026-10-21"))
        Reminders.snooze(c, "a", "2026-10-20", "a", "", Reminders.SNOOZE_SHORT)
        Reminders.killedHere = { throw IllegalStateException("killed") }
        try {
            Reminders.done(c, "a", "2026-10-20")
        } catch (_: IllegalStateException) {
        } finally {
            Reminders.killedHere = {}
        }
        val done = queued().single { it.getString("type") == "done" }.getString("qid")
        // The web code applies it and writes the snapshot after it: the mark goes, and the
        // snooze of that occurrence with it, so it never fires for a done occurrence or hides
        // tomorrow's.
        Store.ack(c, JSONArray().put(done))
        reminders(reminder("a", tomorrow, "2026-10-21"))
        assertFalse(Reminders.isDone(c, "a", "2026-10-20"))
        assertEquals(listOf("a@2026-10-21"), entries())
        Reminders.arm(c)
        assertEquals(tomorrow, Store.prefs(c).getLong("nextAlarm", 0))
    }

    @Test
    fun aSnoozeSetAfterTheDoneStaysWhenItsMarkGoes() {
        // Done, then the task reopened elsewhere and this occurrence snoozed again here: the
        // newer snooze isn't the done one's, so the mark going doesn't take it.
        val tomorrow = now + 24 * hour - minute
        reminders(reminder("a", now - minute, "2026-10-20"), reminder("a", tomorrow, "2026-10-21"))
        Reminders.done(c, "a", "2026-10-20")
        val done = queued().single { it.getString("type") == "done" }.getString("qid")
        Thread.sleep(5)
        Reminders.snooze(c, "a", "2026-10-20", "a", "", Reminders.SNOOZE_SHORT)
        Store.ack(c, JSONArray().put(done))
        reminders(reminder("a", tomorrow, "2026-10-21"))
        assertFalse(Reminders.isDone(c, "a", "2026-10-20"))
        // The snooze, which stands in for the task's later reminders until it fires.
        assertEquals(listOf("a@2026-10-20"), entries())
    }

    @Test
    fun theSnoozeOutlivesTheProcess() {
        // Only what's stored counts: a fresh arm (after a kill, a restart) still has it.
        Reminders.snooze(c, "a", "", "Call Anna", "", Reminders.SNOOZE_MORNING)
        Store.prefs(c).edit().remove("nextAlarm").commit()
        Reminders.arm(c)
        assertEquals(Reminders.morning(now), Store.prefs(c).getLong("nextAlarm", 0))
        assertEquals("Call Anna", Reminders.next(c)!!.title)
    }

    private fun at(y: Int, mo: Int, d: Int, h: Int, mi: Int = 0) =
        java.util.Calendar.getInstance().apply { clear(); set(y, mo - 1, d, h, mi) }.timeInMillis

    @Test
    fun morningIsTheNextDaysNine() {
        assertEquals(at(2026, 10, 30, 9), Reminders.snoozeUntil(at(2026, 10, 29, 14, 30), Reminders.SNOOZE_MORNING))
        // Before 9 in the morning it's still tomorrow: "tomorrow" was asked for.
        assertEquals(at(2026, 10, 30, 9), Reminders.morning(at(2026, 10, 29, 7)))
        assertEquals(at(2026, 10, 30, 9), Reminders.morning(at(2026, 10, 29, 23, 59)))
        // Up in the night, it's after sleeping: this morning.
        assertEquals(at(2026, 10, 30, 9), Reminders.morning(at(2026, 10, 30, 2)))
        // Month and year ends.
        assertEquals(at(2027, 1, 1, 9), Reminders.morning(at(2026, 12, 31, 18)))
        // Older notifications send no choice: the short one.
        assertEquals(at(2026, 10, 29, 14, 45), Reminders.snoozeUntil(at(2026, 10, 29, 14, 30), null))
    }

    @Test
    fun morningKeepsNineAcrossADstChange() {
        val tz = java.util.TimeZone.getDefault()
        try {
            java.util.TimeZone.setDefault(java.util.TimeZone.getTimeZone("Europe/Berlin"))
            // The night clocks go back (2026-10-25 03:00 → 02:00): still 9:00 on the wall.
            assertEquals(at(2026, 10, 25, 9), Reminders.morning(at(2026, 10, 24, 20)))
        } finally {
            java.util.TimeZone.setDefault(tz)
        }
    }

    @Test
    fun displayedAndDismiss() {
        QuickAdd.setNotification(c, false)
        reminders(reminder("a", now - minute / 2, "2026-10-20"), reminder("b", now - minute / 2))
        val shown = Reminders.displayed(c)
        val byId = (0 until shown.length()).associate { shown.getJSONObject(it).let { d -> d.getString("id") to d.optString("occ") } }
        assertEquals(mapOf("a" to "2026-10-20", "b" to ""), byId)

        Reminders.dismiss(c, "a")
        Reminders.dismiss(c, "b")
        // The summary goes with the last reminder.
        assertEquals(0, shadowOf(nm).allNotifications.size)
    }

    @Test
    fun theLogKeepsHowLateEachWas() {
        reminders(reminder("a", now - minute / 2))
        val log = Reminders.firedLog(c)
        assertEquals(1, log.length())
        assertTrue(log.getJSONObject(0).getBoolean("shown"))
    }

    @Test
    fun remindersGiveOneLongBuzzOnANewChannel() {
        reminders(reminder("a", now - minute / 2))
        assertEquals("reminders_long", shownReminders().single().channelId)
        val ch = nm.getNotificationChannel("reminders_long")
        assertTrue(ch.shouldVibrate())
        assertArrayEquals(longArrayOf(0, 700), ch.vibrationPattern)
        assertEquals(NotificationManager.IMPORTANCE_HIGH, ch.importance)
    }

    @Test
    fun theOldChannelGoesAndAMutedOneStaysMuted() {
        nm.createNotificationChannel(NotificationChannel("reminders", "Reminders", NotificationManager.IMPORTANCE_LOW))
        nm.createNotificationChannel(NotificationChannel("lab_buzz_long_1", "Lab: Long buzz", NotificationManager.IMPORTANCE_HIGH))
        Reminders.channels(c)
        assertNull(nm.getNotificationChannel("reminders"))
        assertNull(nm.getNotificationChannel("lab_buzz_long_1"))
        assertEquals(NotificationManager.IMPORTANCE_LOW, nm.getNotificationChannel("reminders_long").importance)
    }

    // What a reminder says and shows (yS5JGtyB): snapshot.ts writes the text, this draws it.

    private fun shownBy(tag: String) = shadowOf(nm).activeNotifications.filter { it.tag == tag }.map { it.notification }

    private fun wall(t: Long) = SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.ROOT).format(Date(t))

    @Test
    fun aTaskSaysItsListCountsDownToItsTimeAndShowsItsNotesWhenExpanded() {
        val at = now - minute / 2
        // Due in about half an hour (the wall clock has minutes only).
        val until = now + 31 * minute
        reminders(
            reminder("a", at, title = "Call Anna").put("body", "At 19:30").put("sub", "Work")
                .put("until", wall(until)).put("notes", "Ask about Sunday")
                .put("color", JSONObject().put("light", "#2255aa").put("dark", "#88aaff"))
        )
        val n = shownReminders().single()
        assertEquals("reminders_long", n.channelId)
        assertEquals("At 19:30", n.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        assertEquals("Work", n.extras.getCharSequence(Notification.EXTRA_SUB_TEXT).toString())
        assertTrue(n.extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER))
        assertTrue(n.extras.getBoolean(Notification.EXTRA_CHRONOMETER_COUNT_DOWN))
        assertEquals(until / minute, n.`when` / minute)
        assertEquals(0xff2255aa.toInt(), n.color)
        assertEquals("At 19:30\nAsk about Sunday", n.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString())
        assertEquals("Reminder", n.publicVersion.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
    }

    @Test
    fun atOrAfterItsTimeATaskDoesntCountDown() {
        val at = now - minute / 2
        reminders(reminder("a", at).put("until", wall(now - 5 * minute)))
        val n = shownReminders().single()
        assertFalse(n.extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER))
        assertEquals(at, n.`when`)
    }

    @Test
    fun aRoutineComesOnItsOwnChannelWithItsGoalAsProgress() {
        reminders(
            reminder("h", now - minute / 2, occ = "2026-10-20", title = "Water", habit = true, left = 2)
                .put("body", "1 of 3 today").put("sub", "Routine").put("target", 3)
        )
        val n = shownReminders().single()
        assertEquals(Reminders.ROUTINES_CHANNEL, n.channelId)
        assertEquals("Routine", n.extras.getCharSequence(Notification.EXTRA_SUB_TEXT).toString())
        assertEquals(3, n.extras.getInt(Notification.EXTRA_PROGRESS_MAX))
        assertEquals(1, n.extras.getInt(Notification.EXTRA_PROGRESS))
        assertEquals("Routine reminder", n.publicVersion.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
    }

    @Test
    fun theRoutinesChannelStartsAsMutedAsTheRemindersOne() {
        nm.createNotificationChannel(NotificationChannel("reminders_long", "Reminders", NotificationManager.IMPORTANCE_LOW))
        Reminders.channels(c)
        assertEquals(NotificationManager.IMPORTANCE_LOW, nm.getNotificationChannel(Reminders.ROUTINES_CHANNEL).importance)
    }

    @Test
    fun routinesDueInTheSameMinuteComeAsOneNotice() {
        // Two times in the same minute, both in the last one (what counts as just due)
        val t = now
        val second = t - 1000
        val first = maxOf((second / minute) * minute, t - 59_000)
        reminders(
            reminder("h1", first, occ = "d", title = "Water", habit = true).put("sub", "Routine"),
            reminder("h2", second, occ = "d", title = "Stretch", habit = true).put("sub", "Routine"),
            reminder("a", first, title = "Call Anna"),
        )
        val joint = shownBy(Reminders.ROUTINES_TAG).single()
        assertEquals("2 routines to do", joint.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
        assertEquals(listOf("Water", "Stretch"), joint.extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)!!.map { it.toString() })
        assertEquals(Reminders.ROUTINES_CHANNEL, joint.channelId)
        // The task comes by itself, and none of the routines does.
        assertEquals(listOf("a"), shownReminders().map { it.extras.getString(Reminders.EXTRA_ITEM) })
    }

    @Test
    fun aSnoozedTaskKeepsItsListAndSaysItWasSnoozed() {
        val t = now
        reminders(reminder("a", t + hour, title = "Call Anna").put("sub", "Work").put("snoozed", "Snoozed, was at 19:30"))
        Reminders.snooze(c, "a", "", "Call Anna", "At 19:30")
        // The snooze's own entry, 15 minutes on (the task's at its time stays too)
        val e = Reminders.entries(c).first { it.at < t + 30 * minute }
        assertEquals("Snoozed, was at 19:30", e.body)
        assertEquals("Work", e.sub)
    }

    @Test
    fun aCountdownStillTellsTheAppWhenItFired() {
        val at = now - minute / 2
        reminders(reminder("a", at).put("until", wall(now + 31 * minute)))
        // What the web code drops once seen elsewhere goes by the fire time, not the task's.
        assertEquals(at, Reminders.displayed(c).getJSONObject(0).getLong("at"))
    }

    @Test
    fun aJointRoutinesNoticeSwipedAwayMarksEachSeen() {
        val t = now
        val second = t - 1000
        val first = maxOf((second / minute) * minute, t - 59_000)
        reminders(
            reminder("h1", first, occ = "d", title = "Water", habit = true),
            reminder("h2", second, occ = "d", title = "Stretch", habit = true),
        )
        val joint = shownBy(Reminders.ROUTINES_TAG).single()
        val swiped = shadowOf(joint.deleteIntent).savedIntent
        ReminderReceiver.handle(c, swiped, swiped.action!!)
        assertEquals(listOf("h1", "h2"), queued().filter { it.optString("type") == "reminderSeen" }.map { it.optString("itemId") })
    }
}
