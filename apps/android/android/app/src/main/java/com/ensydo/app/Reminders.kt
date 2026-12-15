package com.ensydo.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import android.util.Log
import com.ensydo.shared.Vault
import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.UUID
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Reminders, shown by native code from the snapshot (Store), so they fire without the app: one
 * exact alarm for the next one, armed again whenever one fires, the snapshot changes, the phone
 * restarts or the clock or time zone changes.
 *
 * A reminder's `local` is its wall-clock time: due dates are floating, so after a time-zone
 * change the instant is worked out again here (a snooze isn't floating). Everything due since
 * the last check is shown (up to 12 h back: after a restart, missed ones show at the first
 * unlock), each once (`shown`).
 */
object Reminders {

    private const val TAG = "EnsydoReminders"
    /**
     * A channel's vibration is fixed once it exists, and a deleted channel comes back with its
     * old settings when its ID is used again, so a new pattern needs a new ID. `reminders` had
     * the phone's default vibration; reminders give one long buzz (task xcU1W92F).
     */
    const val CHANNEL = "reminders_long"
    /**
     * Routines have their own channel (yS5JGtyB), so they can be muted or get their
     * own sound apart from tasks. It starts as the reminders channel is set then.
     */
    const val ROUTINES_CHANNEL = "routines"
    private val OLD_CHANNELS = listOf("reminders")
    /** One long buzz (on/off timings in ms, starting with the delay). */
    val VIBRATION = longArrayOf(0, 700)
    const val EXTRA_ITEM = "com.ensydo.app.ITEM"
    const val EXTRA_AT = "com.ensydo.app.AT"
    /** The routines of a joint notice (showRoutines) */
    const val EXTRA_ITEMS = "com.ensydo.app.ITEMS"
    const val EXTRA_OCC = "com.ensydo.app.OCC"
    const val NOTIFICATION_TAG = "reminder"
    /** Several routines due in the same minute: one notice for them (`showRoutines`) */
    const val ROUTINES_TAG = "routines"
    /** Reminders stack with our other notices (NoticeGroup, which says why it's a group of our own). */
    const val GROUP = NoticeGroup.GROUP
    const val SNOOZE_MINUTES = 15
    /** Snooze until the morning: this hour, the next day (before MORNING_CUTOFF: the same day) */
    const val MORNING_HOUR = 9
    /** Up at 2 a.m., "tomorrow" means after sleeping, so until 4 it's this morning's 9:00. */
    private const val MORNING_CUTOFF = 4
    const val EXTRA_SNOOZE = "com.ensydo.app.SNOOZE"
    /** The notification's snooze buttons (Android shows three actions: Done and these two). */
    const val SNOOZE_SHORT = "short"
    const val SNOOZE_MORNING = "morning"
    private const val LOOK_BACK_MS = 12 * 60 * 60 * 1000L
    private const val FIRED_LOG_SIZE = 50
    private const val SHOWN_KEEP_MS = 35L * 24 * 60 * 60 * 1000
    private const val DONE_KEEP_MS = 60L * 24 * 60 * 60 * 1000

    /** One upcoming reminder. */
    class Entry(
        val id: String,
        val at: Long,
        val title: String = "",
        val body: String = "",
        val habit: Boolean = false,
        val test: Boolean = false,
        /** Its wall-clock time ("YYYY-MM-DDTHH:mm") if it's floating, else null */
        val local: String? = null,
        /** Which occurrence: a task's start date ("" without one), a habit's day (snapshot.ts) */
        val occ: String = "",
        /** A habit's check-ins still to go that day */
        val left: Int = 1,
        /** An on-schedule repeat: every occurrence not done here reminds, not just the first */
        val every: Boolean = false,
        /** The header's sub-text: the task's list, "Routine" */
        val sub: String = "",
        /** A task's line once snoozed ("Snoozed, was at 19:30") */
        val snoozed: String = "",
        /** Before the task's time: that time's wall clock ("YYYY-MM-DDTHH:mm"), counted down to */
        val until: String = "",
        /** The accent for a light and a dark shade (0: none) */
        val color: Int = 0,
        val colorDark: Int = 0,
        /** Expanded: the task's notes or its checklist's progress */
        val notes: String = "",
        /** A routine's goal for the day when more than once */
        val target: Int = 0,
        /** The daily overdue nudge (snapshot.ts; also `test`, for older APKs): a tap opens Today */
        val nudge: Boolean = false,
    ) {
        /** Shown once: a floating one by its wall-clock time, so a zone change doesn't repeat it. */
        fun key(): String = "$id@${local ?: at.toString()}"
    }

    private fun instant(r: JSONObject): Long {
        val local = r.optString("local", "")
        if (r.optBoolean("floating", false) && local.isNotEmpty()) {
            try {
                // The phone's zone now, which may not be the one the web code computed `at` in.
                return SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.ROOT).parse(local)!!.time
            } catch (_: ParseException) {
                // fall back to the instant
            }
        }
        return r.optLong("at", 0)
    }

    private fun color(s: String?): Int =
        try {
            if (s.isNullOrEmpty()) 0 else Color.parseColor(s)
        } catch (_: IllegalArgumentException) {
            0
        }

    private fun entry(r: JSONObject): Entry {
        val local = r.optString("local", "")
        val color = r.optJSONObject("color")
        return Entry(
            id = r.optString("id"),
            at = instant(r),
            title = r.optString("title"),
            body = r.optString("body"),
            habit = r.optBoolean("habit", false),
            test = r.optBoolean("test", false),
            local = if (r.optBoolean("floating", false) && local.isNotEmpty()) local else null,
            occ = r.optString("occ", ""),
            left = maxOf(1, r.optInt("left", 1)),
            every = r.optBoolean("every", false),
            sub = r.optString("sub", ""),
            snoozed = r.optString("snoozed", ""),
            until = r.optString("until", ""),
            color = color(color?.optString("light")),
            colorDark = color(color?.optString("dark")),
            notes = r.optString("notes", ""),
            target = r.optInt("target", 0),
            nudge = r.optBoolean("nudge", false),
        )
    }

    private fun JSONArray.objects(): List<JSONObject> = (0 until length()).mapNotNull { optJSONObject(it) }

    /**
     * The snapshot's reminders and the local ones (snoozes, tests), less what was done outside the
     * app: of an on-schedule repeat, every occurrence not done here (each reminds, ticked off or
     * not); of another task, only its first occurrence not done here yet (the snapshot carries a
     * repeating task's next ones, so they fire even if the web code never moves the task on); of
     * a habit, the days that still need a check-in.
     */
    fun entries(c: Context): List<Entry> {
        val all = LinkedHashMap<String, Entry>()
        val snap = Store.snapshot(c).optJSONArray("reminders") ?: JSONArray()
        for (list in listOf(snap, local(c))) {
            for (r in list.objects()) {
                val e = entry(r)
                if (e.id.isEmpty() || e.at == 0L) continue
                all[e.key()] = e
            }
        }
        val done = doneMarks(c)
        // A task's current occurrence: the first one not done here.
        val current = HashMap<String, String>()
        for (e in all.values) {
            if (e.habit || e.test || e.every || doneCount(done, e.id, e.occ) > 0) continue
            val cur = current[e.id]
            if (cur == null || e.occ < cur) current[e.id] = e.occ
        }
        return all.values.filter { e ->
            when {
                e.test -> true
                e.habit -> doneCount(done, e.id, e.occ) < e.left
                e.every -> doneCount(done, e.id, e.occ) == 0
                else -> e.occ == current[e.id]
            }
        }
    }

    // Done outside the app: which occurrences, until the web code has applied it (Store.ack)
    // and written a snapshot after it.

    private fun doneMarks(c: Context): JSONObject =
        try {
            JSONObject(Store.prefs(c).getString("done", "{}")!!)
        } catch (_: JSONException) {
            JSONObject()
        }

    private fun doneKey(id: String, occ: String) = "$id|$occ"

    private fun doneCount(done: JSONObject, id: String, occ: String): Int =
        done.optJSONObject(doneKey(id, occ))?.optJSONArray("qids")?.length() ?: 0

    /** Whether this occurrence of a task was done here (the widget hides it). */
    fun isDone(c: Context, id: String, occ: String?): Boolean = doneCount(doneMarks(c), id, occ.orEmpty()) > 0

    @Synchronized
    private fun markDone(c: Context, id: String, occ: String, qid: String) {
        val done = doneMarks(c)
        val k = doneKey(id, occ)
        val m = done.optJSONObject(k) ?: JSONObject().put("qids", JSONArray())
        m.getJSONArray("qids").put(qid)
        m.put("at", System.currentTimeMillis())
        done.put(k, m)
        Store.prefs(c).edit().putString("done", done.toString()).commit()
    }

    /**
     * After a new snapshot: forgets the marks whose queue entries the web code has applied (the
     * snapshot shows their effect now), and very old ones.
     */
    @Synchronized
    fun forgetApplied(c: Context) {
        val done = doneMarks(c)
        val queued = Store.queue(c).objects().map { it.optString("qid") }.toSet()
        val cutoff = System.currentTimeMillis() - DONE_KEEP_MS
        val keep = JSONObject()
        for (k in done.keys()) {
            val m = done.optJSONObject(k)
            if (m == null || m.optLong("at") < cutoff) continue
            val qids = m.optJSONArray("qids") ?: JSONArray()
            val still = JSONArray()
            for (i in 0 until qids.length()) if (qids.optString(i) in queued) still.put(qids.optString(i))
            if (still.length() == 0) continue
            keep.put(k, JSONObject().put("qids", still).put("at", m.optLong("at")))
        }
        Store.prefs(c).edit().putString("done", keep.toString()).commit()
    }

    /** A task's current occurrence ("" if it has no reminders here). */
    private fun currentOcc(c: Context, id: String): String = entries(c).firstOrNull { it.id == id && !it.habit }?.occ ?: ""

    // Local reminders: snoozes until the web code has applied them, and test reminders.

    // Sealed by the Keystore like the snapshot (they carry titles); plain from before.
    private fun local(c: Context): JSONArray =
        try {
            val s = Store.prefs(c).getString("local", "[]")!!
            JSONArray(if (Vault.isSealed(s)) Vault.open(s) else s)
        } catch (_: JSONException) {
            JSONArray()
        } catch (e: Exception) {
            Log.e(TAG, "reading local reminders failed", e)
            JSONArray()
        }

    private fun putLocal(c: Context, list: JSONArray) {
        val text = list.toString()
        val stored = try {
            Vault.seal(text)
        } catch (e: Exception) {
            Log.e(TAG, "sealing local reminders failed, kept plain", e)
            text
        }
        Store.prefs(c).edit().putString("local", stored).apply()
    }

    @Synchronized
    private fun addLocal(c: Context, e: Entry) {
        val now = System.currentTimeMillis()
        val keep = JSONArray()
        for (r in local(c).objects()) if (r.optLong("at") > now - LOOK_BACK_MS) keep.put(r)
        keep.put(
            JSONObject()
                .put("id", e.id)
                .put("at", e.at)
                .put("title", e.title)
                .put("body", e.body)
                .put("habit", e.habit)
                .put("test", e.test)
                .put("occ", e.occ)
                .put("every", e.every)
                .put("sub", e.sub)
                .put("notes", e.notes)
                .apply {
                    if (e.color != 0) put("color", JSONObject().put("light", hex(e.color)).put("dark", hex(e.colorDark)))
                }
        )
        putLocal(c, keep)
    }

    private fun hex(c: Int) = String.format(Locale.ROOT, "#%06x", c and 0xffffff)

    @Synchronized
    private fun dropLocal(c: Context, id: String) {
        val keep = JSONArray()
        for (r in local(c).objects()) if (r.optString("id") != id) keep.put(r)
        putLocal(c, keep)
    }

    // Shown reminders

    private fun shown(c: Context): MutableSet<String> = HashSet(Store.prefs(c).getStringSet("shown", emptySet()).orEmpty())

    private fun saveShown(c: Context, shown: Set<String>) {
        // Kept as long as the snapshot looks ahead, not just a day: after the clock was set
        // forward and back again, what was shown must not show again.
        val cutoff = System.currentTimeMillis() - SHOWN_KEEP_MS
        val cutoffLocal = wallClock(cutoff)
        val keep = shown.filterTo(HashSet()) { k ->
            val time = k.substring(k.lastIndexOf('@') + 1)
            if ("T" in time) time > cutoffLocal else (time.toLongOrNull() ?: 0) > cutoff
        }
        Store.prefs(c).edit().putStringSet("shown", keep).apply()
    }

    /** "YYYY-MM-DDTHH:mm" in the phone's zone now; compares correctly as a string. */
    private fun wallClock(t: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.ROOT).format(Date(t))

    /**
     * Shows what's due, then arms the alarm for the next one. Runs on every alarm, snapshot,
     * restart and clock change; cheap.
     */
    @Synchronized
    fun arm(c: Context) {
        val prefs = Store.prefs(c)
        val now = System.currentTimeMillis()
        // Not after now: the clock was put back (by hand, or a network time correction), and
        // what comes due from now on must still fire.
        val since = minOf(now, maxOf(prefs.getLong("since", now), now - LOOK_BACK_MS))
        // Floating reminders go by the wall clock: after travelling east, the ones whose time has
        // now passed here fire; after travelling west, none fires twice (key()).
        val nowLocal = wallClock(now)
        var sinceLocal = prefs.getString("sinceLocal", null) ?: wallClock(since)
        val floor = wallClock(now - LOOK_BACK_MS)
        if (sinceLocal < floor) sinceLocal = floor
        if (sinceLocal > nowLocal) sinceLocal = nowLocal
        val shown = shown(c)
        var next = Long.MAX_VALUE
        val due = ArrayList<Entry>()
        for (e in entries(c)) {
            if (e.key() in shown) continue
            if (e.at <= now) {
                // A minute of slack: an entry the web code wrote just before its time.
                val recent = if (e.local != null) e.local >= sinceLocal else e.at > since - 60_000
                if (recent) due.add(e)
            } else if (e.at < next) {
                next = e.at
            }
        }
        // Routines due in the same minute come as one notice (more than one), the rest one by one.
        val (together, alone) = joinRoutines(due)
        for (group in together) showRoutines(c, group, now)
        for (e in alone) show(c, e, now)
        for (e in due) shown.add(e.key())
        saveShown(c, shown)
        // A summary left alone (its last notice tapped or swiped away) goes, and its count follows.
        if (due.isEmpty()) NoticeGroup.update(c)
        prefs.edit().putLong("since", now).putString("sinceLocal", nowLocal).apply()
        setAlarm(c, if (next == Long.MAX_VALUE) 0 else next)
    }

    private fun alarmIntent(c: Context): PendingIntent {
        val i = Intent(c, ReminderReceiver::class.java).setAction(ReminderReceiver.FIRE)
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun setAlarm(c: Context, at: Long) {
        val am = c.getSystemService(AlarmManager::class.java)
        val pi = alarmIntent(c)
        Store.prefs(c).edit().putLong("nextAlarm", at).apply()
        if (at == 0L) {
            am.cancel(pi)
            return
        }
        if (canExact(c)) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        } else {
            // Without exact alarms (the user turned them off): Android picks a moment near it.
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        }
    }

    fun canExact(c: Context): Boolean = Build.VERSION.SDK_INT < 31 || c.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()

    fun cancelAll(c: Context) {
        c.getSystemService(AlarmManager::class.java).cancel(alarmIntent(c))
        val nm = c.getSystemService(NotificationManager::class.java)
        for (n in nm.activeNotifications) if (n.tag == NOTIFICATION_TAG || n.tag == ROUTINES_TAG) nm.cancel(n.tag, n.id)
        NoticeGroup.update(c)
    }

    // Notifications

    fun channels(c: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val l = Lang.of(c)
        val nm = c.getSystemService(NotificationManager::class.java)
        val ch = NotificationChannel(CHANNEL, l.getString(R.string.channel_reminders), NotificationManager.IMPORTANCE_HIGH)
        ch.description = l.getString(R.string.channel_reminders_desc)
        ch.enableVibration(true)
        ch.vibrationPattern = VIBRATION
        // The old channel's importance and sound carry over, so a muted or blocked reminders
        // channel stays that way. Only applies while the new channel doesn't exist yet.
        if (nm.getNotificationChannel(CHANNEL) == null) {
            OLD_CHANNELS.firstNotNullOfOrNull { nm.getNotificationChannel(it) }?.let { old ->
                ch.importance = old.importance
                ch.setSound(old.sound, old.audioAttributes)
            }
        }
        nm.createNotificationChannel(ch)
        // Routines: as the reminders channel is set when it first comes (muted stays muted).
        val routines = NotificationChannel(ROUTINES_CHANNEL, l.getString(R.string.channel_routines), NotificationManager.IMPORTANCE_HIGH)
        routines.description = l.getString(R.string.channel_routines_desc)
        routines.enableVibration(true)
        routines.vibrationPattern = VIBRATION
        if (nm.getNotificationChannel(ROUTINES_CHANNEL) == null) {
            nm.getNotificationChannel(CHANNEL)?.let { tasks ->
                routines.importance = tasks.importance
                routines.setSound(tasks.sound, tasks.audioAttributes)
                routines.enableVibration(tasks.shouldVibrate())
                tasks.vibrationPattern?.let { routines.vibrationPattern = it }
            }
        }
        nm.createNotificationChannel(routines)
        for (id in OLD_CHANNELS) nm.deleteNotificationChannel(id)
        // The vibration lab's channels (lab_buzz_*) are removed.
        for (old in nm.notificationChannels) if (old.id.startsWith("lab_buzz_")) nm.deleteNotificationChannel(old.id)
        nm.deleteNotificationChannelGroup("lab_buzz")
    }

    fun notificationId(itemId: String): Int = itemId.hashCode()

    private fun action(c: Context, action: String, e: Entry, code: Int, snooze: String? = null): PendingIntent {
        val i = Intent(c, ReminderReceiver::class.java)
            .setAction(action)
            .putExtra(EXTRA_ITEM, e.id)
            .putExtra(EXTRA_AT, e.at)
            .putExtra(EXTRA_OCC, e.occ)
            .putExtra("title", e.title)
            .putExtra("body", e.body)
            .putExtra("habit", e.habit)
        if (snooze != null) i.putExtra(EXTRA_SNOOZE, snooze)
        return PendingIntent.getBroadcast(c, notificationId(e.id) * 8 + code, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun builder(c: Context, channel: String = CHANNEL): Notification.Builder =
        if (Build.VERSION.SDK_INT >= 26) {
            Notification.Builder(c, channel)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(c)
        }

    /** The wall clock "YYYY-MM-DDTHH:mm" in the phone's zone now, or 0 */
    private fun wallClockAt(local: String): Long =
        try {
            if (local.isEmpty()) 0 else SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.ROOT).parse(local)!!.time
        } catch (_: ParseException) {
            0
        }

    /** The accent that reads on the shade the phone shows now (light or dark) */
    private fun accent(c: Context, light: Int, dark: Int): Int {
        val night = c.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        return if (night && dark != 0) dark else light
    }

    /**
     * What a reminder's header and expanded view show besides its title and line (yS5JGtyB):
     * the list or "Routine" as sub-text, a countdown to the task's time while it's ahead (else
     * when it was due), the list's or routine's colour, a routine's goal as segments, a task's notes.
     */
    internal fun decorate(b: Notification.Builder, e: Entry, now: Long, accent: Int, done: Int = 0): Notification.Builder {
        if (e.sub.isNotEmpty()) b.setSubText(e.sub)
        val until = wallClockAt(e.until)
        if (until > now) {
            b.setWhen(until).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
        } else {
            b.setWhen(e.at).setShowWhen(true)
        }
        if (accent != 0) b.setColor(accent)
        if (e.habit && e.target > 1) {
            val count = (e.target - e.left + done).coerceIn(0, e.target)
            if (Build.VERSION.SDK_INT >= 36) {
                val style = Notification.ProgressStyle()
                    .setProgressSegments(List(e.target) { Notification.ProgressStyle.Segment(1).apply { if (accent != 0) setColor(accent) } })
                    .setProgress(count)
                b.setStyle(style)
            } else {
                b.setProgress(e.target, count, false)
            }
        } else if (!e.habit && e.notes.isNotEmpty()) {
            b.setStyle(Notification.BigTextStyle().bigText(if (e.body.isEmpty()) e.notes else "${e.body}\n${e.notes}"))
        }
        return b
    }

    private fun show(c: Context, e: Entry, now: Long) {
        channels(c)
        val l = Lang.of(c)
        val b = builder(c, if (e.habit) ROUTINES_CHANNEL else CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(e.title.ifEmpty { l.getString(R.string.untitled) })
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            .setContentIntent(
                if (e.nudge) {
                    PendingIntent.getActivity(
                        c,
                        notificationId(e.id),
                        MainActivity.viewIntent(c, "today"),
                        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                    )
                } else {
                    MainActivity.openIntent(c, if (e.test) null else e.id, notificationId(e.id))
                },
            )
        NoticeGroup.join(b)
        LockScreen.private(c, b, l.getString(if (e.habit) R.string.lock_routine else R.string.lock_reminder))
        if (e.body.isNotEmpty()) b.setContentText(e.body)
        decorate(b, e, now, accent(c, e.color, e.colorDark), if (e.habit) doneCount(doneMarks(c), e.id, e.occ) else 0)
        if (Build.VERSION.SDK_INT < 26) {
            @Suppress("DEPRECATION")
            b.setPriority(Notification.PRIORITY_HIGH)
                .setDefaults(Notification.DEFAULT_SOUND or Notification.DEFAULT_LIGHTS)
                .setVibrate(VIBRATION)
        }
        if (!e.test) {
            // Swiped away: seen, so the web app on other devices drops it too.
            b.setDeleteIntent(action(c, ReminderReceiver.SEEN, e, 3))
            b.addAction(Notification.Action.Builder(null, l.getString(R.string.done), action(c, ReminderReceiver.DONE, e, 1)).build())
            if (!e.habit) {
                b.addAction(
                    Notification.Action.Builder(null, l.getString(R.string.snooze, SNOOZE_MINUTES), action(c, ReminderReceiver.SNOOZE, e, 2, SNOOZE_SHORT)).build()
                )
                val morning = android.text.format.DateFormat.getTimeFormat(c).format(Date(morning(System.currentTimeMillis())))
                b.addAction(
                    Notification.Action.Builder(null, l.getString(R.string.snooze_morning, morning), action(c, ReminderReceiver.SNOOZE, e, 4, SNOOZE_MORNING)).build()
                )
            }
        }
        val n = b.build()
        n.extras.putString(EXTRA_ITEM, e.id)
        n.extras.putString(EXTRA_OCC, e.occ)
        // When it fired: `when` is the task's time while it counts down to it
        n.extras.putLong(EXTRA_AT, e.at)
        try {
            c.getSystemService(NotificationManager::class.java).notify(NOTIFICATION_TAG, notificationId(e.id), n)
            NoticeGroup.update(c)
            log(c, e, now, true)
        } catch (ex: SecurityException) {
            // No permission to post notifications.
            Log.w(TAG, "can't show a reminder: ${ex.message}")
            log(c, e, now, false)
        }
    }

    /**
     * Of what's due now, the routines due in the same minute, where there's more than one: they
     * come as one notice ("3 routines to do", their names as lines); the rest come one by one.
     */
    fun joinRoutines(due: List<Entry>): Pair<List<List<Entry>>, List<Entry>> {
        val byMinute = due.filter { it.habit && !it.test }.groupBy { it.at / 60_000L }.values
        val together = byMinute.filter { it.size > 1 }
        val joined = together.flatten().toSet()
        return together to due.filter { it !in joined }
    }

    /**
     * Routines due together: one notice on the routines channel, their names as lines. No Done
     * (which one?): a tap opens Updates › For you, where each waits with its own.
     */
    private fun showRoutines(c: Context, group: List<Entry>, now: Long) {
        channels(c)
        val l = Lang.of(c)
        val minute = group.first().at / 60_000L
        val names = group.map { it.title.ifEmpty { l.getString(R.string.untitled) } }
        val title = l.resources.getQuantityString(R.plurals.routines_due, group.size, group.size)
        val style = Notification.InboxStyle()
        for (n in names) style.addLine(n)
        val b = builder(c, ROUTINES_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(title)
            .setContentText(names.joinToString(", "))
            .setSubText(group.first().sub)
            .setWhen(group.first().at)
            .setShowWhen(true)
            .setStyle(style)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            .setContentIntent(
                // The stack summary's: the same place
                PendingIntent.getActivity(
                    c, 1, MainActivity.viewIntent(c, NoticeGroup.VIEW),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                ),
            )
        // Swiped away: each of them seen, so other devices drop theirs (as one by one).
        val seen = Intent(c, ReminderReceiver::class.java)
            .setAction(ReminderReceiver.SEEN)
            .putExtra(EXTRA_ITEMS, group.map { it.id }.toTypedArray())
            .putExtra(EXTRA_AT, group.first().at)
        b.setDeleteIntent(PendingIntent.getBroadcast(c, minute.toInt(), seen, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        NoticeGroup.join(b)
        LockScreen.private(c, b, l.getString(R.string.lock_routine))
        if (Build.VERSION.SDK_INT < 26) {
            @Suppress("DEPRECATION")
            b.setPriority(Notification.PRIORITY_HIGH)
                .setDefaults(Notification.DEFAULT_SOUND or Notification.DEFAULT_LIGHTS)
                .setVibrate(VIBRATION)
        }
        try {
            c.getSystemService(NotificationManager::class.java).notify(ROUTINES_TAG, minute.toInt(), b.build())
            NoticeGroup.update(c)
            for (e in group) log(c, e, now, true)
        } catch (ex: SecurityException) {
            Log.w(TAG, "can't show routines: ${ex.message}")
            for (e in group) log(c, e, now, false)
        }
    }

    /** Recent reminders and how late they were, for the health check and telemetry. */
    @Synchronized
    private fun log(c: Context, e: Entry, now: Long, shown: Boolean) {
        val all = firedLog(c)
        all.put(JSONObject().put("at", e.at).put("shownAt", now).put("shown", shown).put("test", e.test && !e.nudge))
        val keep = JSONArray()
        for (i in maxOf(0, all.length() - FIRED_LOG_SIZE) until all.length()) keep.put(all.opt(i))
        Store.prefs(c).edit().putString("fired", keep.toString()).apply()
    }

    fun firedLog(c: Context): JSONArray =
        try {
            JSONArray(Store.prefs(c).getString("fired", "[]")!!)
        } catch (_: JSONException) {
            JSONArray()
        }

    // What the buttons do

    /**
     * Done outside the app (a reminder's button, a tick in the widget): this occurrence (null:
     * the current one) is marked here at once, so its reminders stop and a repeating task's next
     * one takes over, then the web code applies it from the queue.
     */
    fun done(c: Context, itemId: String, occ: String?) {
        val o = occ ?: currentOcc(c, itemId)
        dismiss(c, itemId)
        dropLocal(c, itemId)
        val qid = UUID.randomUUID().toString()
        val q = Store.entry("done", itemId).put("occ", o).put("qid", qid)
        markDone(c, itemId, o, qid)
        Store.enqueue(c, q)
    }

    /**
     * When a snooze ends: SNOOZE_SHORT in SNOOZE_MINUTES, SNOOZE_MORNING the next morning at
     * MORNING_HOUR in the phone's zone (anything else, from older notifications: short).
     */
    fun snoozeUntil(now: Long, choice: String?): Long =
        if (choice == SNOOZE_MORNING) morning(now) else now + SNOOZE_MINUTES * 60_000L

    /** The next morning's MORNING_HOUR:00, or this morning's while it's before MORNING_CUTOFF. */
    fun morning(now: Long): Long {
        val cal = Calendar.getInstance()
        cal.timeInMillis = now
        if (cal.get(Calendar.HOUR_OF_DAY) >= MORNING_CUTOFF) cal.add(Calendar.DAY_OF_MONTH, 1)
        cal.set(Calendar.HOUR_OF_DAY, MORNING_HOUR)
        cal.set(Calendar.MINUTE, 0)
        cal.set(Calendar.SECOND, 0)
        cal.set(Calendar.MILLISECOND, 0)
        return cal.timeInMillis
    }

    /**
     * Snoozed here at once (works even if the web code never runs, and the alarm is armed again
     * from the stored entry after a restart), then in the task through the queue (`snoozedUntil`,
     * as an edit in the app would), so other devices see it.
     */
    fun snooze(c: Context, itemId: String, occ: String?, title: String?, body: String?, choice: String? = SNOOZE_SHORT, firedAt: Long = 0L) {
        dismiss(c, itemId)
        val o = occ ?: currentOcc(c, itemId)
        // Its list, colour and notes stay; its line says it's snoozed (snapshot.ts's `snoozed`),
        // as worked out for the reminder tapped (each one's text is for its own day).
        val mine = entries(c).filter { it.id == itemId && !it.habit && it.occ == o }
        val was = mine.firstOrNull { it.at == firedAt } ?: mine.firstOrNull()
        val e = Entry(
            id = itemId,
            occ = o,
            at = snoozeUntil(System.currentTimeMillis(), choice),
            title = title.orEmpty(),
            body = was?.snoozed?.ifEmpty { null } ?: body.orEmpty(),
            sub = was?.sub.orEmpty(),
            color = was?.color ?: 0,
            colorDark = was?.colorDark ?: 0,
            notes = was?.notes.orEmpty(),
        )
        addLocal(c, e)
        Store.enqueue(c, Store.entry("snooze", itemId).put("until", e.at))
    }

    /** A reminder in a minute, through the same alarm, to check that reminders arrive. */
    fun test(c: Context) {
        val l = Lang.of(c)
        addLocal(
            c,
            Entry(
                id = "test",
                at = System.currentTimeMillis() + 60_000L,
                title = l.getString(R.string.test_title),
                body = l.getString(R.string.test_body),
                test = true,
            )
        )
        arm(c)
    }

    fun dismiss(c: Context, itemId: String) {
        c.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_TAG, notificationId(itemId))
        NoticeGroup.update(c)
    }

    /** The reminders on screen now: `{ id, occ }` (snapshot.ts's Displayed). */
    fun displayed(c: Context): JSONArray {
        val out = JSONArray()
        for (n in c.getSystemService(NotificationManager::class.java).activeNotifications) {
            if (n.tag != NOTIFICATION_TAG) continue
            val id = n.notification.extras.getString(EXTRA_ITEM) ?: continue
            val d = JSONObject().put("id", id)
            n.notification.extras.getString(EXTRA_OCC)?.let { d.put("occ", it) }
            // When it was due: one seen on another device goes (snapshot.ts's finished)
            d.put("at", n.notification.extras.getLong(EXTRA_AT, n.notification.`when`))
            out.put(d)
        }
        return out
    }

    /** The next reminder to fire, or null. */
    fun next(c: Context): Entry? {
        val now = System.currentTimeMillis()
        val shown = shown(c)
        return entries(c).filter { it.at > now && it.key() !in shown }.minByOrNull { it.at }
    }
}
