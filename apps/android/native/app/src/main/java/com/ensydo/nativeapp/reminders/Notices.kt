package com.ensydo.nativeapp.reminders

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.res.Resources
import android.content.Intent
import android.util.Log
import com.ensydo.app.TodayWidget
import com.ensydo.nativeapp.MainActivity
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.core.OffMain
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
        val prefs = AlarmBook.prefs(c)
        // A Done tapped and not written yet already settles its occurrence (x9r0Vqk6).
        // Turned off on this phone: none shows, and none is made up for when they're turned on.
        val alarms = if (NotifyAsk.off(c)) emptyList() else AlarmBook.load(c)
        val plan = Alarms.plan(prefs, PendingActions.unsettled(alarms, PendingActions.all(c)), System.currentTimeMillis())
        if (plan.due.isNotEmpty()) channels(c)
        // Routines due in the same minute come as one notice (more than one), the rest one by one.
        val (together, alone) = Alarms.joinRoutines(plan.due) { it.habit }
        for (group in together) showRoutines(c, group)
        for (a in alone) show(c, a)
        Alarms.commit(prefs, plan)
        Alarms.set(c, prefs, plan.next, AlarmReceiver.fire(c))
    }

    /** Signed out: no alarm, no reminder left on screen, no task in the widget, nothing kept. */
    @Synchronized
    fun clear(c: Context) {
        OffMain.check("Notices.clear")
        // First, and whatever comes of the rest: these show titles on the home screen.
        try {
            GlanceBook.clear(c)
        } finally {
            TodayWidget.update(c)
        }
        Alarms.set(c, AlarmBook.prefs(c), 0, AlarmReceiver.fire(c))
        val nm = c.getSystemService(NotificationManager::class.java)
        for (n in nm.activeNotifications) if (n.tag == TAG_ONE || n.tag == TAG_ROUTINES) nm.cancel(n.tag, n.id)
        AlarmBook.clear(c)
        PendingActions.clear(c)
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
        c.getSystemService(NotificationManager::class.java).cancel(TAG_ONE, notificationId(id))
    }

    /** The line under the title: what the reminder is for. */
    private fun line(c: Context, a: Alarm): String = c.getString(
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
            .setContentText(line(c, a))
            .setWhen(a.at)
            .setShowWhen(true)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            // Tapped or swiped away: seen, so other devices drop theirs.
            .setContentIntent(
                openAt(c, if (a.habit) OldIntents.VIEW else OldIntents.TASK, if (a.habit) "routines" else a.id, id) { TapSeen.reminders(it, listOf(a.id), a.at) },
            )
            .setDeleteIntent(AlarmReceiver.seen(c, listOf(a.id), a.at, id))
            .addAction(Notification.Action.Builder(null, c.getString(R.string.notif_done), AlarmReceiver.done(c, a, id)).build())
        sub(c, a)?.let(b::setSubText)
        if (!a.habit) {
            b.addAction(
                Notification.Action.Builder(null, c.getString(R.string.notif_snooze, SNOOZE_MINUTES), AlarmReceiver.snooze(c, a, "short", id)).build(),
            )
            b.addAction(
                Notification.Action.Builder(null, c.getString(R.string.notif_snooze_morning), AlarmReceiver.snooze(c, a, "morning", id)).build(),
            )
        }
        lockScreen(c, b, if (a.habit) R.string.lock_routine else R.string.lock_reminder)
        notify(c, TAG_ONE, id, b.build())
    }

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
        notify(c, TAG_ONE, id, b.build())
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
        notify(c, TAG_ROUTINES, minute, b.build())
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

    internal fun notify(c: Context, tag: String, id: Int, n: Notification) {
        try {
            c.getSystemService(NotificationManager::class.java).notify(tag, id, n)
        } catch (e: SecurityException) {
            // No permission to post notifications.
            Log.w(TAG, "a reminder couldn't show: ${e::class.simpleName}")
        }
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
        val n = Notification.Builder(c, Alarms.CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(c.getString(R.string.notif_test_title))
            .setContentText(c.getString(R.string.notif_test_body))
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            .setContentIntent(open(c, 0))
            .build()
        return try {
            nm.notify(TAG_TEST, 0, n)
            true
        } catch (e: SecurityException) {
            Log.w(TAG, "the test notification couldn't show: ${e::class.simpleName}")
            false
        }
    }

    /** The test notification's tag. */
    const val TAG_TEST = "test"

    /** The short snooze's length, for its button: the core's (`features/reminder.rs` SHORT_MS). */
    private const val SNOOZE_MINUTES = 15
}
