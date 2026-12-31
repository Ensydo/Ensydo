package com.ensydo.nativeapp.reminders

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import androidx.compose.ui.graphics.toArgb
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.ui.ActivityFixtures
import com.ensydo.nativeapp.ui.EnsydoColors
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
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowNotificationManager

/**
 * The native app's reminders (9XB7nBy1): the core's alarms, kept sealed, show when due with
 * their buttons, each once, and the one exact alarm is armed for the next.
 */
@RunWith(RobolectricTestRunner::class)
class NoticesTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val nm get() = c.getSystemService(NotificationManager::class.java)
    private val am get() = shadowOf(c.getSystemService(AlarmManager::class.java))
    /**
     * On the minute, as a floating reminder's time is (its wall clock has no seconds). Taken once:
     * read anew, the minute can turn between setting an alarm and expecting it.
     */
    private val now = System.currentTimeMillis() / 60_000L * 60_000L
    private val minute = 60_000L
    private val hour = 60 * minute

    @Before
    fun setUp() {
        // Robolectric has no AndroidKeyStore: Vault seals with a software key here.
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        offMain {
            Notices.clear(c)
            lookedAnHourAgo()
        }
    }

    /** (A first look looks back a minute only.) */
    private fun lookedAnHourAgo() {
        AlarmBook.prefs(c).edit().putLong("since", now - hour).putString("sinceLocal", Alarms.wallClock(now - hour)).commit()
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
    private fun alarms(vararg alarms: JSONObject, nudges: List<JSONObject> = emptyList(), clock: String = "auto", seen: Map<String, Long> = emptyMap()) = offMain {
        val screen = JSONObject().put("screen", "alarms").put("reminders", JSONArray(alarms.toList()))
            .put("nudges", JSONArray(nudges)).put("nextChangeAt", JSONObject.NULL).put("timeFormat", clock)
            .put("seen", JSONArray(seen.map { (id, at) -> JSONObject().put("id", id).put("at", at) }))
        assertTrue(AlarmBook.save(c, screen.toString()))
        Notices.arm(c)
    }

    /** Those that say something: not the group's summary. */
    private fun shown() = shadowOf(nm).allNotifications.filterNot(NoticeGroup::isSummary)

    private fun summary() = shadowOf(nm).allNotifications.singleOrNull(NoticeGroup::isSummary)

    private fun titles() = shown().map { it.extras.getString(Notification.EXTRA_TITLE) }.toSet()

    /** The alarms were worked out again, as after a sync. */
    private fun again(vararg alarms: JSONObject, seen: Map<String, Long> = emptyMap()) {
        alarms(*alarms, seen = seen)
        offMain { Notices.settle(c) }
    }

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
        assertEquals(listOf("Done", "Snooze 15 min", "Tomorrow 9:00 AM"), actions(n))
        assertEquals(Alarms.CHANNEL, n.channelId)
        // On the lock screen, no title.
        assertEquals(Notification.VISIBILITY_PRIVATE, n.visibility)
        assertEquals("Reminder", n.publicVersion.extras.getString(Notification.EXTRA_TITLE))
    }

    /** The core's `asked`: the [times]th time, [every] minutes apart. */
    private fun JSONObject.asked(times: Int, next: Boolean = true, every: Int = 10) = put(
        "asked",
        JSONObject().put("times", times).put("first", "08:00").put("now", "08:10")
            .put("next", if (next) "08:20" else JSONObject.NULL).put("nextIn", if (next) every * minute else JSONObject.NULL),
    )

    // @feature:reminders.ask-until-done
    @Test
    fun oneThatKeepsAskingSaysWhenItAskedAndTakesDoneOrLater() {
        val at = now - minute / 2
        alarms(alarm("t1", at).asked(1), alarm("t2", at).asked(2), alarm("t3", at).asked(3), alarm("t4", at).asked(13, next = false), clock = "24")
        fun said(id: String) = shown().single { it.extras.getString(Notification.EXTRA_TITLE) == id }.text()
        // The first time it's a reminder like any other, but for its buttons.
        assertEquals("Reminder", said("t1"))
        shown().forEach { assertEquals(listOf("Done", "In an hour"), actions(it)) }
        assertEquals("Asked at 08:00 and 08:10. Asks again at 08:20.", said("t2"))
        assertEquals("Asked 3 times since 08:00. Asks again at 08:20.", said("t3"))
        assertEquals("Asked 13 times since 08:00.", said("t4"))
    }

    // @feature:reminders.ask-until-done
    @Test
    fun aPhoneThatWasOffAsksOnceAndGoesOn() {
        alarms(
            alarm("t1", now - 21 * minute).asked(1),
            alarm("t1", now - 11 * minute).asked(2),
            alarm("t1", now - minute).asked(3),
            alarm("t1", now + 9 * minute).asked(4),
            clock = "24",
        )
        assertEquals("Asked 3 times since 08:00. Asks again at 08:20.", shown().single().text())
        assertEquals(now + 9 * minute, AlarmBook.prefs(c).getLong("nextAlarm", -1))
    }

    // @feature:reminders.ask-until-done
    @Test
    fun oneThatKeepsAskingStopsWhenItsTaskIsDoneElsewhere() {
        alarms(alarm("t1", now - minute).asked(2), alarm("t1", now + 9 * minute).asked(3))
        assertEquals(1, shown().size)
        // Done, deleted or no longer shared: the core lists none of it any more.
        again()
        assertEquals(0, shown().size)
        assertEquals(0L, AlarmBook.prefs(c).getLong("nextAlarm", -1))
    }

    private fun Notification.text() = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()

    private fun Notification.big() = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()

    private fun note(said: String) = JSONObject().put("said", said)

    /** It says what for, on the picked clock, and counts down to the task's time while it's ahead (cVnhWxCQ). */
    // @feature:reminders.notifications @feature:settings.formats
    @Test
    fun itSaysWhatForAndCountsDownToTheTime() {
        val at = now - minute / 2
        val until = now + hour
        alarms(
            alarm("t1", at).put("note", note("at").put("time", "19:30")).put("until", Alarms.wallClock(until)),
            alarm("t2", at, source = "deadline").put("note", note("deadline").put("when", JSONObject().put("day", JSONObject().put("date", "2026-12-16").put("days", 0).put("word", "today")).put("time", "17:00"))),
            clock = "24",
        )
        val (ahead, due) = shown().sortedBy { it.extras.getString(Notification.EXTRA_TITLE) }
        assertEquals("At 19:30", ahead.text())
        assertEquals(until, ahead.`when`)
        assertTrue(ahead.extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER) && ahead.extras.getBoolean(Notification.EXTRA_CHRONOMETER_COUNT_DOWN))
        assertEquals("Tomorrow 09:00", actions(ahead).last())
        assertEquals("Deadline today 17:00", due.text())
        assertEquals(AlarmBook.load(at = "t2"), due.`when`)
        assertEquals(false, due.extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER))
        // The lock screen says neither.
        assertNull(ahead.publicVersion.text())
    }

    private fun AlarmBook.load(at: String): Long = offMain { load(c) }.single { it.id == at }.at

    /** Opened: the description's start, else the checklist's progress, under the line; the list's colour (cVnhWxCQ). */
    // @feature:reminders.notifications
    @Test
    fun openedItHasTheDescriptionOrTheChecklist() {
        val at = now - minute / 2
        val said = alarm("t1", at).put("note", note("due").put("day", JSONObject().put("date", "2026-12-16").put("days", 0).put("word", "today"))).put("notes", "Bring the keys")
        said.getJSONObject("subject").put("color", "teal")
        val listed = alarm("t2", at).put("note", note("nothing")).put("checked", JSONObject().put("done", 1).put("total", 3))
        listed.getJSONObject("subject").put("color", "gray")
        alarms(said, listed)
        val (a, b) = shown().sortedBy { it.extras.getString(Notification.EXTRA_TITLE) }
        assertEquals("Due today\nBring the keys", a.big())
        assertEquals(EnsydoColors(false).tintTone("teal").ink.toArgb(), a.color)
        assertNull(b.text())
        assertEquals("1 of 3 checked", b.big())
        assertEquals(Notification.COLOR_DEFAULT, b.color)
        assertNull(a.publicVersion.big())
    }

    /** A routine's line and its goal for the day (cVnhWxCQ). */
    // @feature:habits.reminders @feature:reminders.streak
    @Test
    @Config(sdk = [35])
    fun aRoutineSaysHowFarItsDayIs() {
        val at = now - minute / 2
        fun routine(id: String, n: JSONObject, before: Long) = alarm(id, at - before * minute, source = "habit", habit = true).put("note", n)
        alarms(
            routine("a", note("routine"), 0),
            routine("b", note("routineGoal").put("count", 1.0).put("target", 3.0), 1).put("goal", JSONObject().put("done", 1).put("total", 3)),
            routine("c", note("routineOpen"), 2),
            routine("d", note("routineStreak"), 3),
        )
        val all = shown().sortedBy { it.extras.getString(Notification.EXTRA_TITLE) }
        assertEquals(listOf("Time for your routine", "1 of 3 today", "Still open today", "Last day to keep your streak"), all.map { it.text() })
        assertEquals(listOf(0 to 0, 3 to 1, 0 to 0, 0 to 0), all.map { it.extras.getInt(Notification.EXTRA_PROGRESS_MAX) to it.extras.getInt(Notification.EXTRA_PROGRESS) })
    }

    /** The same goal on Android 16, whose bar has a piece per time. */
    // @feature:habits.reminders
    @Test
    @Config(sdk = [36])
    fun aRoutinesGoalIsAPiecePerTime() {
        alarms(alarm("a", now - minute / 2, source = "habit", habit = true).put("note", note("routineGoal").put("count", 1.0).put("target", 3.0)).put("goal", JSONObject().put("done", 1).put("total", 3)))
        val style = Notification.Builder.recoverBuilder(c, shown().single()).style as Notification.ProgressStyle
        assertEquals(3 to 1, style.progressSegments.size to style.progress)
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
            setOf("https://app.ensydo.com/t/$task", "https://app.ensydo.com/t/t2", "https://app.ensydo.com/t/h1"),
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

    /** The server ended the session (Kg28w9cn): a Done tapped before is written once the same account logs in again. */
    // @feature:account.login
    @Test
    fun anEndedSessionKeepsTheDoneThatWaits() {
        offMain {
            PendingActions.add(c, JSONObject().put("event", "done").put("id", "t1").put("occ", "2026-12-16"))
            Notices.clear(c, taps = false)
            assertEquals(setOf("t1" to "2026-12-16"), PendingActions.done(c))
            Notices.clear(c)
            assertEquals(emptySet<Pair<String, String>>(), PendingActions.done(c))
        }
    }

    @Test
    fun signedOutLeavesNoNewsAboutOthersAndTheAwayCountStartsOver() {
        val live = ActivityFixtures.notice("a", "completed", "Shop")
        val late = ActivityFixtures.notice("b", "completed", "Cook dinner").copy(live = false)
        offMain { ActivityNotices.post(c, listOf(live, late)) }
        assertEquals(2, shown().size)
        offMain { Notices.clear(c) }
        assertEquals(0, nm.activeNotifications.size)
        assertTrue(c.getSharedPreferences("ensydo-activity", Context.MODE_PRIVATE).all.isEmpty())
    }

    // @feature:reminders.notifications
    @Test
    fun theNotificationsAreOneStackWhichGoesWithTheLast() {
        alarms(alarm("t1", now - minute / 2, title = "Call Anna"), alarm("t2", now - minute / 2, title = "Post"), alarm("t3", now - minute / 2, title = "Taxes"))
        assertEquals(3, shown().size)
        // One group, and only the children make a sound: Android 16 mutes those it bundles itself.
        assertTrue(shown().all { it.group == NoticeGroup.GROUP && it.groupAlertBehavior == Notification.GROUP_ALERT_CHILDREN })
        val s = summary()!!
        assertEquals(NoticeGroup.GROUP to Notification.GROUP_ALERT_CHILDREN, s.group to s.groupAlertBehavior)
        assertTrue(s.extras.getCharSequence(Notification.EXTRA_TEXT).toString().endsWith(" +2"))
        assertEquals("https://app.ensydo.com/updates", tapped(s))
        // Locked: no title.
        assertEquals("Reminder", s.publicVersion.extras.getString(Notification.EXTRA_TITLE))
        for (id in listOf("t1", "t2")) offMain { Notices.dismiss(c, id) }
        assertEquals("Taxes", summary()!!.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        offMain { Notices.dismiss(c, "t3") }
        assertEquals(0, nm.activeNotifications.size)
    }

    /** Swiped away one by one: Android leaves the summary, the swipe's broadcast takes it. */
    @Test
    fun theSummaryGoesWithTheLastSwipedAway() {
        alarms(alarm("t1", now - minute / 2))
        val swipe = shadowOf(shown().single().deleteIntent).savedIntent
        nm.activeNotifications.single { !NoticeGroup.isSummary(it.notification) }.let { nm.cancel(it.tag, it.id) }
        offMain { AlarmReceiver.handle(c, swipe, swipe.action!!) }
        assertNull(summary())
    }

    /**
     * Android on a busy phone: `notify` returns before the notification is taken up and listed, and
     * cancelling a group's summary cancels its children, those taken up meanwhile included.
     */
    @Implements(NotificationManager::class)
    class SlowNotices : ShadowNotificationManager() {
        /** Posted and not on screen yet, by tag. */
        val waiting = LinkedHashMap<String?, Pair<Int, Notification>>()

        @Implementation
        override fun notify(tag: String?, id: Int, n: Notification) {
            if (NoticeGroup.isSummary(n)) super.notify(tag, id, n) else waiting[tag] = id to n
        }

        @Implementation
        override fun cancel(tag: String?, id: Int) {
            if (waiting[tag]?.first == id) waiting.remove(tag)
            val summary = getNotification(tag, id)?.let(NoticeGroup::isSummary) == true
            super.cancel(tag, id)
            if (!summary) return
            waiting.clear()
            for (n in activeNotifications) super.cancel(n.tag, n.id)
        }

        fun come() {
            for ((tag, n) in waiting) super.notify(tag, n.first, n.second)
            waiting.clear()
        }
    }

    /** What [NoticeGroup] put off, run by the test. */
    private fun later(test: (run: (Long) -> Unit) -> Unit) {
        val put = java.util.Collections.synchronizedList(ArrayList<() -> Unit>())
        val before = NoticeGroup.later
        NoticeGroup.later = { _, work -> put += work }
        val run = { ms: Long ->
            SystemClock.setCurrentTimeMillis(SystemClock.uptimeMillis() + ms)
            val now = put.toList()
            put.clear()
            offMain { now.forEach { it() } }
        }
        try {
            test(run)
        } finally {
            // Nothing left over for the next test.
            while (put.isNotEmpty()) run(NoticeGroup.FRESH_MS)
            NoticeGroup.later = before
        }
    }

    /** The alarm and a clock change, or a sync, at once: the second look finds nothing due while the reminder is on its way. */
    // @feature:reminders.notifications
    @Test
    @Config(shadows = [SlowNotices::class])
    fun aSecondLookLeavesTheReminderThatIsAboutToShow() = later { run ->
        val slow = Shadow.extract<SlowNotices>(nm)
        alarms(alarm("t1", now - minute / 2))
        assertEquals(1, slow.waiting.size)
        offMain { Notices.arm(c) }
        slow.come()
        assertEquals(setOf("t1"), titles())
        assertEquals("t1", summary()?.text())
        run(NoticeGroup.LOOK_MS)
        assertEquals(setOf("t1"), titles())
        assertEquals("t1", summary()?.text())
        // Seen listed: swiped away from here on, the summary goes with it.
        val swipe = shadowOf(shown().single().deleteIntent).savedIntent
        nm.cancel(Notices.TAG_ONE, Notices.notificationId("t1"))
        offMain { AlarmReceiver.handle(c, swipe, swipe.action!!) }
        assertNull(summary())
    }

    /** Tapped at once, its summary gone with it: a look right after doesn't bring the summary back. */
    // @feature:reminders.notifications
    @Test
    @Config(shadows = [SlowNotices::class])
    fun aSummaryGoneWithItsLastDoesNotComeBack() = later { run ->
        val slow = Shadow.extract<SlowNotices>(nm)
        alarms(alarm("t1", now - minute / 2))
        slow.come()
        nm.cancelAll()
        // (Not looked at in between.)
        offMain { NoticeGroup.cancel(c) }
        assertNull(summary())
        run(NoticeGroup.LOOK_MS)
        assertNull(summary())
    }

    /** The background sync tells others' news, then looks at what's due. */
    // @feature:updates.shared-notices
    @Test
    @Config(shadows = [SlowNotices::class])
    fun othersNewsAboutToShowOutlivesTheLookAfterIt() = later { _ ->
        alarms()
        offMain {
            ActivityNotices.post(c, listOf(ActivityFixtures.notice("a", "completed", "Shop")))
            Notices.settle(c)
            Notices.arm(c)
        }
        Shadow.extract<SlowNotices>(nm).come()
        assertEquals(1, shown().size)
    }

    /** Done on another device, or signed out, before it shows. */
    // @feature:reminders.notifications
    @Test
    @Config(shadows = [SlowNotices::class])
    fun aReminderAboutToShowCanStillBeTakenBack() = later { _ ->
        val slow = Shadow.extract<SlowNotices>(nm)
        alarms(alarm("t1", now - minute / 2))
        again()
        slow.come()
        assertEquals(0, nm.activeNotifications.size)
        lookedAnHourAgo()
        alarms(alarm("t2", now - minute / 2))
        assertEquals(1, slow.waiting.size)
        offMain { Notices.clear(c) }
        slow.come()
        assertEquals(0, nm.activeNotifications.size)
    }

    /** Never listed, as with its channel off: no summary stays alone. */
    // @feature:reminders.notifications
    @Test
    @Config(shadows = [SlowNotices::class])
    fun theSummaryOfOneThatNeverShowsGoesABitLater() = later { run ->
        alarms(alarm("t1", now - minute / 2))
        Shadow.extract<SlowNotices>(nm).waiting.clear()
        offMain { Notices.arm(c) }
        run(NoticeGroup.LOOK_MS)
        run(NoticeGroup.FRESH_MS)
        assertNull(summary())
    }

    // @feature:reminders.notifications
    @Test
    fun aReminderWhoseTaskIsDoneOrMovedLeavesTheScreen() {
        val due = now - minute / 2
        alarms(alarm("done", due), alarm("open", due), alarm("moved", due))
        assertEquals(setOf("done", "open", "moved"), titles())
        // "moved" has its next reminder tomorrow.
        again(alarm("open", due), alarm("moved", now + 24 * hour))
        assertEquals(setOf("open"), titles())
        // Nothing changed: it stays.
        again(alarm("open", due))
        assertEquals(setOf("open"), titles())
        again()
        assertEquals(0, nm.activeNotifications.size)
    }

    /** Tapped, swiped away, Done or Snooze on another device (dr9qWNb3): it goes here too, also last night's. */
    // @feature:reminders.notifications
    @Test
    fun aReminderSeenOnAnotherDeviceLeavesTheScreen() {
        AlarmBook.prefs(c).edit().putLong("since", now - 13 * hour).putString("sinceLocal", Alarms.wallClock(now - 13 * hour)).commit()
        val due = now - minute / 2
        val lastNight = now - 11 * hour - 45 * minute
        alarms(alarm("seen", due), alarm("old", lastNight), alarm("later", due), alarm("open", due))
        assertEquals(setOf("seen", "old", "later", "open"), titles())
        // (Of "later" an earlier one was seen, not this one.)
        val seen = mapOf("seen" to due, "old" to lastNight, "later" to due - hour)
        again(alarm("later", due), alarm("open", due), seen = seen)
        assertEquals(setOf("later", "open"), titles())
    }

    /**
     * Seen on another device while the core still listed it as one to come (the alarm was late, or
     * this phone's clock behind): it doesn't come any more, the next one of the same task does.
     */
    // @feature:reminders.notifications
    @Test
    fun aReminderAlreadySeenElsewhereIsNotShownWhenItsAlarmComesLate() {
        val due = now - minute
        alarms(alarm("seen", due), alarm("seen", now + hour), alarm("open", due), seen = mapOf("seen" to due))
        assertEquals(setOf("open"), titles())
        assertEquals(1, shown().size)
        val next = AlarmBook.prefs(c).getLong("nextAlarm", 0)
        assertEquals(now + hour, next)
    }

    /** What the core doesn't list isn't always done: an old one, a routine's of another day, the nudge, or when the list can't be read. */
    @Test
    fun aReminderThatMayStillWaitStays() {
        val due = now - minute / 2
        // (The helper's day, 2026-12-16, isn't today.)
        alarms(alarm("h1", due, source = "habit", habit = true), alarm("t1", due))
        AlarmBook.prefs(c).edit().putString("list", "not sealed").commit()
        offMain { Notices.settle(c) }
        assertEquals(setOf("h1", "t1"), titles())
        again()
        assertEquals(setOf("h1"), titles())
        offMain { Notices.clear(c) }
        AlarmBook.prefs(c).edit().putLong("since", now - 13 * hour).putString("sinceLocal", Alarms.wallClock(now - 13 * hour)).commit()
        alarms(alarm("old", now - 11 * hour - 45 * minute))
        assertEquals(setOf("old"), titles())
        again()
        assertEquals(setOf("old"), titles())
    }

    /** The phone went west: the same reminder is ahead again. It rang already, so it stays instead of ringing twice. */
    @Test
    fun aReminderAheadAgainAfterAZoneChangeStays() {
        val zone = java.util.TimeZone.getDefault()
        try {
            java.util.TimeZone.setDefault(java.util.TimeZone.getTimeZone("Europe/Berlin"))
            AlarmBook.prefs(c).edit().putString("sinceLocal", Alarms.wallClock(now - hour)).commit()
            val a = alarm("t1", now - minute / 2)
            alarms(a)
            assertEquals(setOf("t1"), titles())
            java.util.TimeZone.setDefault(java.util.TimeZone.getTimeZone("Europe/London"))
            again(a)
            assertEquals(setOf("t1"), titles())
        } finally {
            java.util.TimeZone.setDefault(zone)
        }
    }

    /** A tap takes its notification without telling: the summary follows with the next look. */
    @Test
    fun theSummaryFollowsATap() {
        val both = arrayOf(alarm("t1", now - minute / 2), alarm("t2", now - minute / 2))
        alarms(*both)
        nm.activeNotifications.filter { !NoticeGroup.isSummary(it.notification) }.forEach { nm.cancel(it.tag, it.id) }
        alarms(*both)
        assertNull(summary())
    }

    /** A routine ticked today goes, and several in one notification only when all are. */
    @Test
    fun routinesDoneTodayLeaveTheScreen() {
        val due = now - minute / 2
        val today = Alarms.wallClock(System.currentTimeMillis()).take(10)
        fun habit(id: String) = alarm(id, due, source = "habit", habit = true).put("occ", today)
        alarms(habit("h1"), habit("h2"), habit("h3"), habit("h4"))
        val before = shown().size
        again(habit("h1"), habit("h2"), habit("h3"), habit("h4"))
        assertEquals(before, shown().size)
        again()
        assertEquals(0, nm.activeNotifications.size)
    }

    /** Several routines in one notification: it goes once each was seen on another device. */
    @Test
    fun routinesSeenOnAnotherDeviceLeaveTheScreenTogether() {
        val due = now - minute / 2
        val both = arrayOf(alarm("h1", due, source = "habit", habit = true), alarm("h2", due, source = "habit", habit = true))
        alarms(*both)
        assertEquals(1, shown().size)
        again(both[1], seen = mapOf("h1" to due))
        assertEquals(1, shown().size)
        again(seen = mapOf("h1" to due, "h2" to due))
        assertEquals(0, nm.activeNotifications.size)
    }

    /** During the move the core's alarms aren't there yet: what comes due meanwhile isn't counted as shown. */
    @Test
    fun anArmBeforeTheFirstAlarmsLosesNoReminder() {
        val since = AlarmBook.prefs(c).getLong("since", 0)
        offMain { Notices.arm(c) }
        assertEquals(since, AlarmBook.prefs(c).getLong("since", 0))
        // Nor while the list can't be opened.
        AlarmBook.prefs(c).edit().putString("list", "not sealed").commit()
        offMain { Notices.arm(c) }
        assertEquals(since, AlarmBook.prefs(c).getLong("since", 0))
        alarms(alarm("meanwhile", now - 5 * minute))
        assertEquals(setOf("meanwhile"), titles())
    }
}
