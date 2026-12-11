package com.ensydo.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build

/**
 * What others did in shared lists (assigned, commented, joined: apps/web src/lib/activity.ts),
 * while the app is in the background. One per task or list (`key`): a burst of comments shows
 * as its latest. A tap opens the task, or just the app.
 *
 * `seen` (JSON `[[space, seq], …]`): the sync positions of what it tells.
 * Swiping it away queues them as seen (ReminderReceiver.ACTIVITY_SEEN), so other devices don't
 * tell it again; the web code cancels it once it's seen elsewhere (`cancel`). `quiet`: the
 * catch-up summary ("12 updates while you were away"), on a channel that doesn't alert.
 * They stack with reminders and our other notices (NoticeGroup).
 */
object ActivityNotice {

    private const val CHANNEL = "activity"
    private const val QUIET_CHANNEL = "activity_quiet"
    const val TAG = "activity"
    const val EXTRA_SEEN = "com.ensydo.app.SEEN"

    fun show(c: Context, key: String, title: String, body: String?, itemId: String?, seen: String? = null, quiet: Boolean = false) {
        val l = Lang.of(c)
        val nm = c.getSystemService(NotificationManager::class.java)
        val b = if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(
                if (quiet) {
                    NotificationChannel(QUIET_CHANNEL, l.getString(R.string.channel_activity_quiet), NotificationManager.IMPORTANCE_LOW)
                } else {
                    NotificationChannel(CHANNEL, l.getString(R.string.channel_activity), NotificationManager.IMPORTANCE_DEFAULT)
                }
            )
            Notification.Builder(c, if (quiet) QUIET_CHANNEL else CHANNEL)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(c)
        }
        b.setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(title)
            .setShowWhen(true)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_SOCIAL)
            .setContentIntent(MainActivity.openIntent(c, itemId, key.hashCode()))
        NoticeGroup.join(b)
        LockScreen.private(c, b, l.getString(R.string.lock_activity))
        if (quiet) b.setOnlyAlertOnce(true)
        if (!seen.isNullOrEmpty()) {
            val i = Intent(c, ReminderReceiver::class.java)
                .setAction(ReminderReceiver.ACTIVITY_SEEN)
                .putExtra(EXTRA_SEEN, seen)
            b.setDeleteIntent(PendingIntent.getBroadcast(c, key.hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        }
        if (!body.isNullOrEmpty()) b.setContentText(body).setStyle(Notification.BigTextStyle().bigText(body))
        try {
            nm.notify(TAG, key.hashCode(), b.build())
            NoticeGroup.update(c)
        } catch (_: SecurityException) {
            // No permission (Android 13+): nothing to show.
        }
    }

    /** Removes the notices with these keys (seen on another device). */
    fun cancel(c: Context, keys: List<String>) {
        val nm = c.getSystemService(NotificationManager::class.java)
        for (k in keys) nm.cancel(TAG, k.hashCode())
        if (keys.isNotEmpty()) NoticeGroup.update(c)
    }
}
