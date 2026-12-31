package com.ensydo.nativeapp.reminders

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.content.res.Resources
import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.compose.ui.graphics.toArgb
import com.ensydo.app.TodayWidget
import com.ensydo.nativeapp.MainActivity
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.screens.reminders.noticeText
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.RowWords
import com.ensydo.nativeapp.widget.GlanceBook
import com.ensydo.shared.Alarms

/**
 * Reminders on the phone (9XB7nBy1): what's due shows as a notification, and the one exact alarm
 * is armed for the next ([Alarms], the scheduler the Capacitor app shares). Runs on every alarm,
 * every change of the core's alarms, a restart and a clock or zone change; never on the main
 * thread. What fires and when is the core's ([AlarmBook]); this only draws it.
 */
object Notices {
    private const val TAG = "EnsydoAlarms"

    /** A reminder's notification: tagged, its id the task's or routine's. */
    const val TAG_ONE = "reminder"

    /** Several routines due in the same minute: one notification, its id the minute. */
    const val TAG_ROUTINES = "routines"

    /** Shows what's due, then arms the alarm for the next one. */
    @Synchronized
    fun arm(c: Context) {
        OffMain.check("Notices.arm")
        val now = System.currentTimeMillis()
        val prefs = AlarmBook.prefs(c)
        // Turned off on this phone: none shows, and none is made up for when they're turned on.
        // None kept yet (the Capacitor app's are on their way, movein/) or none that can be read now:
        // nothing is looked at, so what comes due meanwhile still shows with the next list.
        val alarms = if (NotifyAsk.off(c)) emptyList() else unseen(AlarmBook.kept(c) ?: return, now)
        // A Done tapped and not written yet already settles its occurrence (x9r0Vqk6).
        val plan = Alarms.plan(prefs, PendingActions.unsettled(alarms, PendingActions.all(c)), now)
        if (plan.due.isNotEmpty()) channels(c)
        // Routines due in the same minute come as one notice (more than one), the rest one by one.
        val (together, alone) = Alarms.joinRoutines(plan.due) { it.habit }
        for (group in together) showRoutines(c, group)
        for (a in alone) show(c, a)
        // How late the last of those that showed came: one channel may be off, the other not.
        if (plan.due.isNotEmpty()) {
            val tasks = NotifyAsk.shows(c, Alarms.CHANNEL)
            val routines = NotifyAsk.shows(c, Alarms.ROUTINES_CHANNEL)
            val at = plan.due.maxOf { if (if (it.habit) routines else tasks) it.at else 0L }
            if (at > 0) Health.came(c, at)
        }
        Alarms.commit(prefs, plan)
        // (One tapped or swiped away tells nobody: the stack's summary follows here.)
        if (plan.due.isEmpty()) NoticeGroup.cancel(c)
        Alarms.set(c, prefs, plan.next, AlarmReceiver.fire(c))
    }

    /**
     * The alarms but for those due that were seen already: seen on another device while this phone's
     * alarm was late or its clock behind, when the core still listed it as one to come (dr9qWNb3).
     * Of a reminder that keeps asking only the newest: a phone that was off rings once for it.
     */
    private fun unseen(kept: AlarmBook.Kept, now: Long) = kept.alarms.filter {
        it.at > now || ((kept.seen[it.id] ?: -1L) < it.at && !(it.asked?.nextIn?.let { next -> it.at + next <= now } ?: false))
    }

    /**
     * The core's alarms were worked out again and kept ([AlarmBook.save]): the reminders on screen
     * whose task was done, moved to another day or deleted, here or on another device, go (the
     * web's `finished`), as do those of a routine done today and those seen on another device
     * (tapped, swiped away, Done or Snooze there). The core lists what fired in the last 12 h and
     * still waits; an older one stays until it's seen, as do the nudge and an event's.
     */
    // @feature:reminders.notifications
    @Synchronized
    fun settle(c: Context, now: Long = System.currentTimeMillis()) {
        OffMain.check("Notices.settle")
        if (NoticeGroup.shown(c).none { it.notification.extras.containsKey(EXTRA_IDS) }) return
        // (Unreadable isn't "none left".)
        val kept = AlarmBook.kept(c) ?: return
        val list = kept.alarms
        val waiting = list.filter { it.at <= now + 60_000L }.mapTo(HashSet()) { it.id to it.occ }
        // The very same one, ahead again: the phone went west, or its clock back. It doesn't ring twice.
        val same = list.mapTo(HashSet()) { it.key() }
        val today = Alarms.wallClock(now).take(10)
        NoticeGroup.cancel(c) { n ->
            val x = n.notification.extras
            val ids = x.getStringArray(EXTRA_IDS)
            val occs = x.getStringArray(EXTRA_OCCS)
            if (ids == null || occs == null) return@cancel false
            val at = x.getLong(EXTRA_AT)
            // Several routines' notification goes when each was seen.
            if (ids.isNotEmpty() && ids.all { (kept.seen[it] ?: -1L) >= at }) return@cancel true
            at > now - LISTED_MS &&
                // A routine's day is over at midnight: the core lists only today's.
                (!x.getBoolean(EXTRA_HABIT) || occs.all { it == today }) &&
                ids.indices.none { (ids[it] to occs[it]) in waiting } &&
                x.getStringArray(EXTRA_KEYS).orEmpty().none { it in same }
        }
    }

    /** What notification [b] is of, for [settle]. */
    private fun mark(b: Notification.Builder, of: List<Alarm>) = b.addExtras(
        Bundle().apply {
            putStringArray(EXTRA_IDS, of.map { it.id }.toTypedArray())
            putStringArray(EXTRA_OCCS, of.map { it.occ }.toTypedArray())
            putStringArray(EXTRA_KEYS, of.map { it.key() }.toTypedArray())
            putLong(EXTRA_AT, of.first().at)
            putBoolean(EXTRA_HABIT, of.first().habit)
        },
    )

    private const val EXTRA_IDS = "com.ensydo.nativeapp.ids"
    private const val EXTRA_OCCS = "com.ensydo.nativeapp.occs"
    private const val EXTRA_KEYS = "com.ensydo.nativeapp.keys"
    private const val EXTRA_AT = "com.ensydo.nativeapp.at"
    private const val EXTRA_HABIT = "com.ensydo.nativeapp.habit"

    /** How far back the core surely lists what fired: its 12 h, less what a list may be old. */
    private const val LISTED_MS = Alarms.LOOK_BACK_MS - 30 * 60_000L

    /**
     * Signed out: no alarm, no reminder left on screen, no task in the widget, nothing kept. Without
     * [taps] the buttons tapped and not written yet stay, for the same account's next log-in.
     */
    @Synchronized
    fun clear(c: Context, taps: Boolean = true) {
        OffMain.check("Notices.clear")
        // First, and whatever comes of the rest: these show titles on the home screen.
        try {
            GlanceBook.clear(c)
        } finally {
            TodayWidget.update(c)
        }
        Alarms.set(c, AlarmBook.prefs(c), 0, AlarmReceiver.fire(c))
        NoticeGroup.cancel(c) { it.tag == TAG_ONE || it.tag == TAG_ROUTINES }
        DownloadNotice.clear(c)
        AlarmBook.clear(c)
        if (taps) PendingActions.clear(c)
        ActivityNotices.clear(c)
    }

    fun channels(c: Context) = Alarms.channels(
        c,
        Alarms.Names(c.getString(R.string.channel_reminders), c.getString(R.string.channel_reminders_desc)),
        Alarms.Names(c.getString(R.string.channel_routines), c.getString(R.string.channel_routines_desc)),
    )

    fun notificationId(id: String): Int = id.hashCode()

    /** A reminder's notification goes (its button was tapped). */
    fun dismiss(c: Context, id: String) {
        NoticeGroup.cancel(c) { it.tag == TAG_ONE && it.id == notificationId(id) }
    }

    /** From the second time on, what a reminder that keeps asking says: "Asked at 8:00 and 8:10. Asks again at 8:20."; else null. */
    // @feature:reminders.ask-until-done
    private fun askedLine(c: Context, a: Alarm, words: RowWords): String? {
        val asked = a.asked?.takeIf { it.times > 1 } ?: return null
        val so = if (asked.times == 2) c.getString(R.string.notif_asked_twice, words.time(asked.first), words.time(asked.now))
        else c.getString(R.string.notif_asked_times, asked.times, words.time(asked.first))
        return asked.next?.let { "$so ${c.getString(R.string.notif_asks_again, words.time(it))}" } ?: so
    }

    /** The line under the title: what the reminder is for (a list kept before it had a [Alarm.note]: only its kind). */
    private fun line(c: Context, a: Alarm, words: RowWords): String = a.note?.let { noticeText(c.resources, words, it) } ?: c.getString(
        when (a.source) {
            "deadline" -> R.string.reminders_deadline
            "snooze" -> R.string.reminders_snoozed
            "streak" -> R.string.notif_routine_streak
            else -> R.string.notif_reminder
        },
    )

    /** The header's sub-text: the task's list ("Inbox" for the Inbox), or "Routine". */
    private fun sub(c: Context, a: Alarm): String? = when {
        a.habit -> c.getString(R.string.reminders_habit)
        a.inbox || a.list == "" -> c.getString(R.string.list_inbox)
        else -> a.list
    }

    internal fun open(c: Context, code: Int, with: (Intent) -> Intent = { it }): PendingIntent = PendingIntent.getActivity(
        c,
        code,
        with(Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /**
     * Opens the app at a task, or at a view: [extra] is [OldIntents]' name for it, [value] its ID or name
     * (the web's `openTask`); [with] adds what the tap saw ([TapSeen]).
     */
    internal fun openAt(c: Context, extra: String, value: String, code: Int, with: (Intent) -> Intent = { it }): PendingIntent = PendingIntent.getActivity(
        c,
        code,
        with(Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP).putExtra(extra, value)),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    // @feature:reminders.notifications @feature:reminders.snooze @feature:habits.reminders @feature:reminders.streak
    private fun show(c: Context, a: Alarm) {
        a.nudge?.let { return showNudge(c, a, it) }
        a.event?.let { return EventNotices.show(c, a, it) }
        val title = a.title.ifEmpty { c.getString(R.string.notif_untitled) }
        val id = notificationId(a.id)
        val b = Notification.Builder(c, if (a.habit) Alarms.ROUTINES_CHANNEL else Alarms.CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(title)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            // Tapped or swiped away: seen, so other devices drop theirs.
            .setContentIntent(
                // (A routine's too: the link of its whole ID opens its details, screens/link.rs.)
                openAt(c, OldIntents.TASK, a.id, id) { TapSeen.reminders(it, listOf(a.id), a.at) },
            )
            .setDeleteIntent(AlarmReceiver.seen(c, listOf(a.id), a.at, id))
            .addAction(Notification.Action.Builder(null, c.getString(R.string.notif_done), AlarmReceiver.done(c, a, id)).build())
        val words = RowWords.of(c, a.timeFormat)
        decorate(c, b, a, askedLine(c, a, words) ?: line(c, a, words))
        sub(c, a)?.let(b::setSubText)
        if (a.asked != null) {
            // It asks for one of two answers: done, or later.
            b.addAction(
                Notification.Action.Builder(null, c.getString(R.string.notif_in_an_hour), AlarmReceiver.snooze(c, a, "hour", id)).build(),
            )
        } else if (!a.habit) {
            b.addAction(
                Notification.Action.Builder(null, c.getString(R.string.notif_snooze, SNOOZE_MINUTES), AlarmReceiver.snooze(c, a, "short", id)).build(),
            )
            b.addAction(
                Notification.Action.Builder(null, c.getString(R.string.notif_snooze_morning, words.time(MORNING)), AlarmReceiver.snooze(c, a, "morning", id)).build(),
            )
        }
        lockScreen(c, b, if (a.habit) R.string.lock_routine else R.string.lock_reminder)
        mark(b, listOf(a))
        NoticeGroup.post(c, TAG_ONE, id, b)
    }

    /**
     * What the header and the opened notification say besides the title (the Capacitor app's
     * `decorate`, yS5JGtyB): the [body] line, a countdown to the task's time while it's ahead (else
     * when it was due), the list's or the routine's colour, a routine's goal as segments, a
     * task's description or how much of its checklist is done.
     */
    private fun decorate(c: Context, b: Notification.Builder, a: Alarm, body: String) {
        if (body.isNotEmpty()) b.setContentText(body)
        val until = Alarms.instant(a.until)
        if (until > System.currentTimeMillis()) {
            b.setWhen(until).setUsesChronometer(true).setChronometerCountDown(true)
        } else {
            b.setWhen(a.at)
        }
        b.setShowWhen(true)
        val accent = EnsydoColors(night(c)).accentInk(a.color)?.toArgb()
        accent?.let(b::setColor)
        val goal = a.goal?.takeIf { it.total > 1 }
        val more = a.notes.ifEmpty { a.checked?.let { c.getString(R.string.notif_checked, it.done, it.total) }.orEmpty() }
        when {
            goal != null && Build.VERSION.SDK_INT >= 36 -> b.setStyle(
                Notification.ProgressStyle()
                    .setProgressSegments(List(goal.total) { Notification.ProgressStyle.Segment(1).apply { accent?.let(::setColor) } })
                    .setProgress(goal.done.coerceIn(0, goal.total)),
            )
            goal != null -> b.setProgress(goal.total, goal.done.coerceIn(0, goal.total), false)
            more.isNotEmpty() -> b.setStyle(Notification.BigTextStyle().bigText(if (body.isEmpty()) more else "$body\n$more"))
        }
    }

    /** The shade is dark now. */
    private fun night(c: Context) =
        c.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

    /**
     * The morning's overdue nudge (`nudge-text.ts` `nudgeNotification`): "3 overdue, 1 routine
     * behind", the tasks' titles on one line and a line per routine. No Done or Snooze; a tap
     * opens Today, where the overdue ones are on top. One at a time: the next morning's
     * takes its place.
     */
    // @feature:reminders.overdue-digest
    private fun showNudge(c: Context, a: Alarm, o: Overdue) {
        val (title, lines) = nudgeText(c.resources, o) ?: return
        val id = notificationId(a.id)
        val style = Notification.InboxStyle()
        for (l in lines) style.addLine(l)
        val b = Notification.Builder(c, Alarms.CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(title)
            .setContentText(lines.firstOrNull().orEmpty())
            .setStyle(style)
            .setWhen(a.at)
            .setShowWhen(true)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            .setContentIntent(openAt(c, OldIntents.VIEW, "today", id))
        lockScreen(c, b, R.string.lock_nudge)
        NoticeGroup.post(c, TAG_ONE, id, b)
    }


    /** The nudge's title and lines (`nudgeText`); null when nothing is overdue. */
    fun nudgeText(r: Resources, o: Overdue): Pair<String, List<String>>? {
        val untitled = r.getString(R.string.notif_untitled)
        val tasks = if (o.tasks > 0) r.getQuantityString(R.plurals.nudge_tasks, o.tasks, o.tasks) else ""
        val routines = if (o.routines.isNotEmpty()) r.getQuantityString(R.plurals.nudge_routines, o.routines.size, o.routines.size) else ""
        if (tasks.isEmpty() && routines.isEmpty()) return null
        val title = if (tasks.isNotEmpty() && routines.isNotEmpty()) r.getString(R.string.nudge_join, tasks, routines) else tasks.ifEmpty { routines }
        val lines = mutableListOf<String>()
        if (o.tasks > 0) {
            val names = o.titles.map { it.ifEmpty { untitled } }
            val more = o.tasks - names.size
            lines += (names + listOfNotNull(if (more > 0) r.getString(R.string.nudge_more, more) else null)).joinToString(" · ")
        }
        for (b in o.routines) {
            val name = b.name.ifEmpty { untitled }
            val plural = if (b.why == "due") R.plurals.nudge_routine_due else R.plurals.nudge_routine_missed
            lines += r.getQuantityString(plural, b.days, name, b.days)
        }
        return title to lines
    }

    /** Routines due together: one notice, their names as lines; a tap opens the routines. */
    // @feature:habits.reminders
    private fun showRoutines(c: Context, group: List<Alarm>) {
        val minute = (group.first().at / 60_000L).toInt()
        val names = group.map { it.title.ifEmpty { c.getString(R.string.notif_untitled) } }
        val style = Notification.InboxStyle()
        for (n in names) style.addLine(n)
        val b = Notification.Builder(c, Alarms.ROUTINES_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(c.resources.getQuantityString(R.plurals.notif_routines, group.size, group.size))
            .setContentText(names.joinToString(", "))
            .setSubText(c.getString(R.string.reminders_habit))
            .setWhen(group.first().at)
            .setShowWhen(true)
            .setStyle(style)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            .setContentIntent(openAt(c, OldIntents.VIEW, "routines", minute) { i -> TapSeen.reminders(i, group.map { it.id }, group.first().at) })
            .setDeleteIntent(AlarmReceiver.seen(c, group.map { it.id }, group.first().at, minute))
        lockScreen(c, b, R.string.lock_routine)
        mark(b, group)
        NoticeGroup.post(c, TAG_ROUTINES, minute, b)
    }

    /** On the lock screen: only that there's a reminder, no title. */
    internal fun lockScreen(c: Context, b: Notification.Builder, text: Int) {
        b.setVisibility(Notification.VISIBILITY_PRIVATE)
        b.setPublicVersion(
            Notification.Builder(c, Alarms.CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_ensydo)
                .setContentTitle(c.getString(text))
                .build(),
        )
    }

    /**
     * Settings' test notification (the web's `sendTestNotification`): what a reminder looks like
     * on this device, on the reminders' channel. False when it couldn't show (not allowed).
     */
    // @feature:settings.notifications
    fun test(c: Context): Boolean {
        OffMain.check("Notices.test")
        val nm = c.getSystemService(NotificationManager::class.java)
        if (!nm.areNotificationsEnabled()) return false
        channels(c)
        val b = Notification.Builder(c, Alarms.CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(c.getString(R.string.notif_test_title))
            .setContentText(c.getString(R.string.notif_test_body))
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            .setContentIntent(open(c, 0))
        return NoticeGroup.post(c, TAG_TEST, 0, b)
    }

    /** The test notification's tag. */
    const val TAG_TEST = "test"

    /** The short snooze's length, for its button: the core's (`features/reminder.rs` SHORT_MS). */
    private const val SNOOZE_MINUTES = 15

    /** When the long snooze ends, for its button: the core's (`features/reminder.rs` MORNING). */
    private const val MORNING = "09:00"
}
