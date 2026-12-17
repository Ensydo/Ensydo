package com.ensydo.shared

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import androidx.test.core.app.ApplicationProvider
import java.util.TimeZone
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The shared reminder scheduler: what's due, when to wake, each shown once (9XB7nBy1). */
@RunWith(RobolectricTestRunner::class)
// A library has no targetSdk: Robolectric would run at its minSdk, without channels.
@Config(sdk = [36])
class AlarmsTest {

    private class R(override val id: String, override val at: Long, override val local: String? = null, val routine: Boolean = false) : Alarms.Due

    private val c: Context = ApplicationProvider.getApplicationContext()
    private lateinit var prefs: SharedPreferences
    private val zone = TimeZone.getDefault()
    private val minute = 60_000L
    private val hour = 60 * minute
    /** 2026-12-16 12:00 UTC */
    private val now = 1_797_422_400_000L

    @Before
    fun setUp() {
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"))
        prefs = c.getSharedPreferences("alarms-test", Context.MODE_PRIVATE)
        prefs.edit().clear().commit()
    }

    @After
    fun tearDown() = TimeZone.setDefault(zone)

    /** Plans at `t` and commits, as a run shows them: the ids due. */
    private fun run(t: Long, vararg e: R): List<String> {
        val plan = Alarms.plan(prefs, e.toList(), t)
        Alarms.commit(prefs, plan)
        return plan.due.map { it.id }
    }

    @Test
    fun whatsDueShowsOnceAndTheNextOneIsWhenToWake() {
        val all = arrayOf(R("a", now - minute / 2), R("b", now + hour), R("c", now + 2 * hour))
        val plan = Alarms.plan(prefs, all.toList(), now)
        assertEquals(listOf("a"), plan.due.map { it.id })
        assertEquals(now + hour, plan.next)
        Alarms.commit(prefs, plan)
        assertEquals(emptyList<String>(), run(now, *all))
        assertEquals(listOf("b"), run(now + hour, *all))
        assertEquals("c", Alarms.next(prefs, all.toList(), now + hour)!!.id)
        assertNull(Alarms.next(prefs, all.toList(), now + 3 * hour))
    }

    @Test
    fun missedOnesShowUpTo12HoursBack() {
        prefs.edit().putLong("since", now - 24 * hour).commit()
        assertEquals(listOf("recent"), run(now, R("old", now - 13 * hour), R("recent", now - 11 * hour)))
    }

    @Test
    fun theClockGoingBackDoesntSwallowReminders() {
        prefs.edit().putLong("since", now + hour).putString("sinceLocal", Alarms.wallClock(now + hour)).commit()
        assertEquals(listOf("a"), run(now, R("a", now - minute / 2)))
    }

    @Test
    fun oneWrittenJustBeforeItsTimeStillShows() {
        run(now)
        // Written a few seconds after the last run, for a time half a minute before it.
        assertEquals(listOf("late"), run(now + 10_000, R("late", now - 30_000)))
    }

    @Test
    fun aFloatingOneGoesByTheWallClockAcrossAZoneChange() {
        val local = Alarms.wallClock(now + hour) // 14:00 in Berlin
        val f = R("f", Alarms.instant(local), local)
        assertEquals(now + hour, f.at)
        run(now)
        // West to London: 14:00 there is two hours on from now, not one.
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/London"))
        val there = R("f", Alarms.instant(local), local)
        assertEquals(now + 2 * hour, there.at)
        assertEquals(emptyList<String>(), run(now + hour + minute, there))
        assertEquals(listOf("f"), run(now + 2 * hour, there))
        // And back east: 14:00 in Berlin passed, but it showed already.
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"))
        assertEquals(emptyList<String>(), run(now + 2 * hour + minute, R("f", Alarms.instant(local), local)))
    }

    @Test
    fun shownKeysAreKeptFor35Days() {
        val keep = Alarms.keepShown(
            setOf("old@${now - 36 * 24 * hour}", "new@${now - 34 * 24 * hour}", "f@${Alarms.wallClock(now - 36 * 24 * hour)}", "g@${Alarms.wallClock(now - hour)}"),
            now,
        )
        assertEquals(setOf("new@${now - 34 * 24 * hour}", "g@${Alarms.wallClock(now - hour)}"), keep)
    }

    @Test
    fun routinesDueInTheSameMinuteGoTogether() {
        val due = listOf(R("a", now, routine = true), R("t", now), R("b", now + 10_000, routine = true), R("c", now + minute, routine = true))
        val (together, alone) = Alarms.joinRoutines(due) { it.routine }
        assertEquals(listOf(listOf("a", "b")), together.map { g -> g.map { it.id } })
        assertEquals(listOf("t", "c"), alone.map { it.id })
    }

    @Test
    fun theAlarmIsExactAndGoesWhenThereIsNone() {
        val pi = PendingIntent.getBroadcast(c, 0, Intent("test.FIRE"), PendingIntent.FLAG_IMMUTABLE)
        val am = shadowOf(c.getSystemService(AlarmManager::class.java))
        Alarms.set(c, prefs, now + hour, pi)
        assertEquals(now + hour, am.peekNextScheduledAlarm()!!.triggerAtMs)
        assertEquals(now + hour, prefs.getLong("nextAlarm", -1))
        Alarms.set(c, prefs, 0, pi)
        assertNull(am.peekNextScheduledAlarm())
        assertEquals(0, prefs.getLong("nextAlarm", -1))
    }

    @Test
    fun theChannelsBuzzOnceAndANewOneKeepsTheOldOnesSettings() {
        val nm = c.getSystemService(NotificationManager::class.java)
        val old = android.app.NotificationChannel("reminders", "Old", NotificationManager.IMPORTANCE_LOW)
        nm.createNotificationChannel(old)
        Alarms.channels(c, Alarms.Names("Reminders", "Tasks"), Alarms.Names("Routines", "Routines"))
        val tasks = nm.getNotificationChannel(Alarms.CHANNEL)
        assertEquals(NotificationManager.IMPORTANCE_LOW, tasks.importance)
        assertArrayEquals(Alarms.VIBRATION, tasks.vibrationPattern)
        // Routines start as the reminders channel is set.
        assertEquals(NotificationManager.IMPORTANCE_LOW, nm.getNotificationChannel(Alarms.ROUTINES_CHANNEL).importance)
        assertNull(nm.getNotificationChannel("reminders"))
    }
}
