package com.ensydo.nativeapp.reminders

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.service.notification.StatusBarNotification
import android.util.Log
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.shared.Alarms

/**
 * One stack for the app's notifications, as the Capacitor app's NoticeGroup (JIiQEx9c, pdCvJv0l):
 * everything but the quick-add bar. Without a group of our own Android 16 bundles them itself and
 * posts each one after the first silently while one is still on screen, so today's reminder would
 * make no sound if yesterday's wasn't swiped away. The children alert, the summary never does.
 *
 * The summary is on the reminders channel, so the stack ranks above the quick-add bar. It says the
 * newest one's title and "+N" for the rest; a tap opens Updates. It goes with the last of them.
 */
// @feature:reminders.notifications
object NoticeGroup {
    private const val TAG = "EnsydoAlarms"

    /** The Capacitor app's, as the summary's tag and ID. */
    const val GROUP = "com.ensydo.app.NOTICES"
    private const val SUMMARY_TAG = "reminders"
    private const val SUMMARY_ID = 1

    fun isSummary(n: Notification) = n.flags and Notification.FLAG_GROUP_SUMMARY != 0

    /** The group's notifications on screen. */
    private fun shown(nm: NotificationManager): List<StatusBarNotification> =
        nm.activeNotifications.filter { it.notification.group == GROUP && !isSummary(it.notification) }

    /** Shows [b] in the group; whether it could. Off the main thread. */
    @Synchronized
    fun post(c: Context, tag: String, id: Int, b: Notification.Builder): Boolean {
        val nm = c.getSystemService(NotificationManager::class.java)
        val n = b.setGroup(GROUP).setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN).build()
        return try {
            nm.notify(tag, id, n)
            // (Android may not list it yet.)
            val rest = shown(nm).filterNot { it.tag == tag && it.id == id }
            summary(c, nm, title(n), rest.size)
            true
        } catch (e: SecurityException) {
            // No permission to post notifications.
            Log.w(TAG, "a notification couldn't show: ${e::class.simpleName}")
            false
        }
    }

    /** Takes away those of the group that [which] says; the summary follows. */
    @Synchronized
    fun cancel(c: Context, which: (StatusBarNotification) -> Boolean = { false }) {
        val nm = c.getSystemService(NotificationManager::class.java)
        // (A cancelled one may be listed for a moment longer.)
        val up = shown(nm)
        val gone = up.filter(which)
        val rest = up - gone.toSet()
        for (n in gone) nm.cancel(n.tag, n.id)
        val newest = rest.maxByOrNull { it.postTime } ?: return nm.cancel(SUMMARY_TAG, SUMMARY_ID)
        try {
            summary(c, nm, title(newest.notification), rest.size - 1)
        } catch (e: SecurityException) {
            Log.w(TAG, "the summary couldn't show: ${e::class.simpleName}")
        }
    }

    private fun title(n: Notification) = n.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()

    private fun summary(c: Context, nm: NotificationManager, title: String, more: Int) {
        Notices.channels(c)
        val b = Notification.Builder(c, Alarms.CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(c.getString(R.string.app_name))
            .setContentText(if (more == 0) title else "$title +$more")
            .setGroup(GROUP)
            .setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
            .setGroupSummary(true)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(Notices.openAt(c, OldIntents.VIEW, "updates", SUMMARY_TAG.hashCode()))
        Notices.lockScreen(c, b, R.string.lock_reminder)
        nm.notify(SUMMARY_TAG, SUMMARY_ID, b.build())
    }
}
