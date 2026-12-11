package com.ensydo.app

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.os.Build

/**
 * One stack for our notices: reminders, activity from shared lists, problems (Watchdog), saved
 * downloads (DownloadNotice) and backup results (task JIiQEx9c). The quick-add bar stays outside, its own card.
 *
 * The group has a summary of our own that never alerts (GROUP_ALERT_CHILDREN, also on every
 * child): left to itself, Android 16 bundles an app's notifications into a group of its own and
 * posts every one after the first silently (FLAG_SILENT) while one is still on screen, so
 * today's reminder would come without a sound if yesterday's wasn't swiped away. Each new
 * child still alerts by itself.
 *
 * The summary is on the reminders channel (HIGH), so the stack ranks above the quick-add bar,
 * as reminders did before (ea8e7be0). Its text is the newest notice's title, "+N" with more
 * (Samsung's One UI shows it on the collapsed stack and the lock screen; "2 notifications" said
 * nothing; pdCvJv0l). Tapping it opens Updates › For you,
 * where the app shows missed reminders and others' activity, the stack's usual notices.
 */
object NoticeGroup {

    const val GROUP = "com.ensydo.app.NOTICES"
    /** The tag and ID of the reminders-only summary before, so an old one is replaced. */
    private const val SUMMARY_TAG = "reminders"
    private const val SUMMARY_ID = 1

    /** The tags of the notifications that belong to the group. */
    val TAGS = setOf(Reminders.NOTIFICATION_TAG, Reminders.ROUTINES_TAG, ActivityNotice.TAG, Watchdog.TAG, BackupNotice.RESULT_TAG, DownloadNotice.TAG)

    /** Puts a notice in the group. Post it with one of TAGS, then call `update`. */
    fun join(b: Notification.Builder): Notification.Builder {
        b.setGroup(GROUP)
        if (Build.VERSION.SDK_INT >= 26) b.setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
        return b
    }

    /** The group's notices on screen, newest first. */
    private fun notices(c: Context) =
        c.getSystemService(NotificationManager::class.java).activeNotifications
            .filter { it.tag in TAGS && it.notification.flags and Notification.FLAG_GROUP_SUMMARY == 0 }
            .sortedByDescending { it.postTime }

    /** How many of the group's notices are on screen. */
    fun count(c: Context): Int = notices(c).size

    /** What the summary says: the newest notice's title, and "+N" for the others. */
    fun summaryText(c: Context): String? {
        val all = notices(c)
        if (all.isEmpty()) return null
        val title = all.first().notification.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        return if (all.size == 1) title else "$title +${all.size - 1}"
    }

    /** Where tapping the summary goes: Updates › For you. */
    const val VIEW = "updates"

    /** Logged out: every notice of the group goes (they show the account's tasks), then the summary. */
    fun cancelAll(c: Context) {
        val nm = c.getSystemService(NotificationManager::class.java)
        for (n in nm.activeNotifications) if (n.tag in TAGS) nm.cancel(n.tag, n.id)
        update(c)
    }

    /** Posts the summary with the newest notice's title, or removes it with the last notice. */
    fun update(c: Context) {
        val nm = c.getSystemService(NotificationManager::class.java)
        val text = summaryText(c)
        if (text == null) {
            nm.cancel(SUMMARY_TAG, SUMMARY_ID)
            return
        }
        Reminders.channels(c)
        val l = Lang.of(c)
        val b = if (Build.VERSION.SDK_INT >= 26) {
            Notification.Builder(c, Reminders.CHANNEL)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(c).setPriority(Notification.PRIORITY_HIGH)
        }
        join(b)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(l.getString(R.string.app_name))
            .setContentText(text)
            .setGroupSummary(true)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(
                PendingIntent.getActivity(
                    c, SUMMARY_ID, MainActivity.viewIntent(c, VIEW),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                ),
            )
        try {
            nm.notify(SUMMARY_TAG, SUMMARY_ID, b.build())
            QuickAdd.bump(c)
        } catch (_: SecurityException) {
            // no permission: no notices on screen either
        }
    }
}
