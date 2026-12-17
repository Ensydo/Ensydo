package com.ensydo.shared

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * The reminder scheduler both apps share (9XB7nBy1): one exact alarm for the next reminder,
 * armed again whenever one fires, the reminders change, the phone restarts or the clock or time
 * zone changes. Which reminders there are and when is the app's to say (the Capacitor app's
 * snapshot, the native app's core); this works out what's due now and when to wake next, and
 * keeps its bookkeeping in the app's preferences:
 *
 * - `since` / `sinceLocal`: when it last looked, as an instant and on the wall clock. Everything
 *   due since then shows, up to [LOOK_BACK_MS] back (after a restart, the missed ones at the
 *   first unlock), with a minute of slack for one written just before its time.
 * - `shown`: what showed already ([Due.key]), each once. A floating reminder (a due date: wall
 *   clock) is keyed by its wall-clock time, so after travelling west none shows twice, and after
 *   travelling east the ones whose time has now passed here show. A snooze isn't floating.
 * - `nextAlarm`: the alarm set (0: none).
 */
object Alarms {

    /** How far back a reminder still shows when it was missed. */
    const val LOOK_BACK_MS = 12 * 60 * 60 * 1000L
    /**
     * How long a shown key is kept: as long as reminders are worked out ahead, not just a day:
     * after the clock was set forward and back again, what showed must not show again.
     */
    const val SHOWN_KEEP_MS = 35L * 24 * 60 * 60 * 1000
    /** A minute of slack: one written just before its time still shows. */
    private const val SLACK_MS = 60_000L

    /**
     * A channel's vibration is fixed once it exists, and a deleted channel comes back with its
     * old settings when its ID is used again, so a new pattern needs a new ID. `reminders` had
     * the phone's default vibration; reminders give one long buzz (task xcU1W92F).
     */
    const val CHANNEL = "reminders_long"
    /**
     * Routines have their own channel (yS5JGtyB), so they can be muted or get their own sound
     * apart from tasks. It starts as the reminders channel is set then.
     */
    const val ROUTINES_CHANNEL = "routines"
    /** Channels from before [CHANNEL], whose importance and sound it takes over. */
    val OLD_CHANNELS = listOf("reminders")
    /** One long buzz (on/off timings in ms, starting with the delay). */
    val VIBRATION = longArrayOf(0, 700)

    /** A reminder, as far as the scheduler cares. */
    interface Due {
        /** The task's or routine's id. */
        val id: String
        /** When it fires (ms). */
        val at: Long
        /** Its wall-clock time ("YYYY-MM-DDTHH:mm") if it's floating, else null. */
        val local: String?

        /** Shown once: a floating one by its wall-clock time, so a zone change doesn't repeat it. */
        fun key(): String = "$id@${local ?: at.toString()}"
    }

    /** What [plan] found: what's due now (not shown yet), and when the next one is (0: none). */
    class Plan<T : Due>(val due: List<T>, val next: Long, val now: Long, internal val nowLocal: String)

    /** "YYYY-MM-DDTHH:mm" in the phone's zone now; compares correctly as a string. */
    fun wallClock(t: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.ROOT).format(Date(t))

    /** The wall clock "YYYY-MM-DDTHH:mm" in the phone's zone now (ms), or 0. */
    fun instant(local: String?): Long =
        try {
            if (local.isNullOrEmpty()) 0 else SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.ROOT).parse(local)!!.time
        } catch (_: ParseException) {
            0
        }

    /** What showed already. */
    fun shown(prefs: SharedPreferences): Set<String> = prefs.getStringSet("shown", emptySet()).orEmpty()

    /**
     * Of `entries`, what's due at `now` and not shown yet (in their order), and the next one after
     * `now`. Reads `since` and `shown`; [commit] writes them once the due ones showed.
     */
    fun <T : Due> plan(prefs: SharedPreferences, entries: List<T>, now: Long): Plan<T> {
        // Not after now: the clock was put back (by hand, or a network time correction), and
        // what comes due from now on must still fire.
        val since = minOf(now, maxOf(prefs.getLong("since", now), now - LOOK_BACK_MS))
        val nowLocal = wallClock(now)
        var sinceLocal = prefs.getString("sinceLocal", null) ?: wallClock(since)
        val floor = wallClock(now - LOOK_BACK_MS)
        if (sinceLocal < floor) sinceLocal = floor
        if (sinceLocal > nowLocal) sinceLocal = nowLocal
        val shown = shown(prefs)
        var next = Long.MAX_VALUE
        val due = ArrayList<T>()
        for (e in entries) {
            if (e.key() in shown) continue
            if (e.at <= now) {
                val local = e.local
                val recent = if (local != null) local >= sinceLocal else e.at > since - SLACK_MS
                if (recent) due.add(e)
            } else if (e.at < next) {
                next = e.at
            }
        }
        return Plan(due, if (next == Long.MAX_VALUE) 0 else next, now, nowLocal)
    }

    /** After the due ones of `plan` showed: they're kept as shown, and now is the new `since`. */
    fun commit(prefs: SharedPreferences, plan: Plan<*>) {
        val shown = HashSet(shown(prefs))
        for (e in plan.due) shown.add(e.key())
        prefs.edit()
            .putStringSet("shown", keepShown(shown, plan.now))
            .putLong("since", plan.now)
            .putString("sinceLocal", plan.nowLocal)
            .apply()
    }

    /** Of `shown`, the keys younger than [SHOWN_KEEP_MS] at `now`. */
    fun keepShown(shown: Set<String>, now: Long): Set<String> {
        val cutoff = now - SHOWN_KEEP_MS
        val cutoffLocal = wallClock(cutoff)
        return shown.filterTo(HashSet()) { k ->
            val time = k.substring(k.lastIndexOf('@') + 1)
            if ("T" in time) time > cutoffLocal else (time.toLongOrNull() ?: 0) > cutoff
        }
    }

    /** The next one to fire after `now` and not shown yet, or null. */
    fun <T : Due> next(prefs: SharedPreferences, entries: List<T>, now: Long): T? {
        val shown = shown(prefs)
        return entries.filter { it.at > now && it.key() !in shown }.minByOrNull { it.at }
    }

    /**
     * Of what's due now, the routines due in the same minute, where there's more than one: they
     * come as one notice ("3 routines to do", their names as lines); the rest come one by one.
     */
    fun <T : Due> joinRoutines(due: List<T>, routine: (T) -> Boolean): Pair<List<List<T>>, List<T>> {
        val byMinute = due.filter(routine).groupBy { it.at / 60_000L }.values
        val together = byMinute.filter { it.size > 1 }
        val joined = together.flatten().toSet()
        return together to due.filter { it !in joined }
    }

    /** Whether exact alarms may be set (the user can turn them off from Android 12 on). */
    fun canExact(c: Context): Boolean =
        Build.VERSION.SDK_INT < 31 || c.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()

    /**
     * Wakes `pi` at `at` (0: cancels it), exactly where allowed, also in Doze; without exact
     * alarms Android picks a moment near it.
     */
    fun set(c: Context, prefs: SharedPreferences, at: Long, pi: PendingIntent) {
        val am = c.getSystemService(AlarmManager::class.java)
        prefs.edit().putLong("nextAlarm", at).apply()
        if (at == 0L) {
            am.cancel(pi)
        } else if (canExact(c)) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        } else {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        }
    }

    /** The names a channel shows in the phone's settings (in the app's language). */
    class Names(val name: String, val description: String)

    /**
     * The reminder channels: [CHANNEL] for tasks and [ROUTINES_CHANNEL], both loud with
     * [VIBRATION]. A new reminders channel takes the importance and sound of the one it replaces
     * (a muted or blocked one stays that way), a new routines channel the reminders channel's.
     * The old ones go.
     */
    fun channels(c: Context, tasks: Names, routines: Names) {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = c.getSystemService(NotificationManager::class.java)
        val ch = NotificationChannel(CHANNEL, tasks.name, NotificationManager.IMPORTANCE_HIGH)
        ch.description = tasks.description
        ch.enableVibration(true)
        ch.vibrationPattern = VIBRATION
        if (nm.getNotificationChannel(CHANNEL) == null) {
            OLD_CHANNELS.firstNotNullOfOrNull { nm.getNotificationChannel(it) }?.let { old ->
                ch.importance = old.importance
                ch.setSound(old.sound, old.audioAttributes)
            }
        }
        nm.createNotificationChannel(ch)
        val r = NotificationChannel(ROUTINES_CHANNEL, routines.name, NotificationManager.IMPORTANCE_HIGH)
        r.description = routines.description
        r.enableVibration(true)
        r.vibrationPattern = VIBRATION
        if (nm.getNotificationChannel(ROUTINES_CHANNEL) == null) {
            nm.getNotificationChannel(CHANNEL)?.let { t ->
                r.importance = t.importance
                r.setSound(t.sound, t.audioAttributes)
                r.enableVibration(t.shouldVibrate())
                t.vibrationPattern?.let { r.vibrationPattern = it }
            }
        }
        nm.createNotificationChannel(r)
        for (id in OLD_CHANNELS) nm.deleteNotificationChannel(id)
    }
}
