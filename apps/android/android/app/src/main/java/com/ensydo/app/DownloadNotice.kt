package com.ensydo.app

import android.app.DownloadManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build

/**
 * A saved attachment (DownloadsPlugin): "<file> · Saved to Downloads", and a tap opens the file
 * in the app that takes its type (8rpuqrLN). Without one, the tap opens the phone's Downloads.
 * Quiet (its own channel, low), private on the lock screen (no file name there), and it stacks
 * with our other notices (NoticeGroup).
 */
object DownloadNotice {

    const val TAG = "download"
    private const val CHANNEL = "downloads"

    /** What opens the file: the app for its type, or the phone's Downloads when there's none. */
    fun viewIntent(c: Context, uri: Uri, type: String): Intent {
        val view = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, type)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        if (view.resolveActivity(c.packageManager) != null) return view
        return Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    fun show(c: Context, uri: Uri, name: String, type: String) {
        val l = Lang.of(c)
        val nm = c.getSystemService(NotificationManager::class.java)
        val b = if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL, l.getString(R.string.channel_downloads), NotificationManager.IMPORTANCE_LOW)
            )
            Notification.Builder(c, CHANNEL)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(c).setPriority(Notification.PRIORITY_LOW)
        }
        val id = uri.hashCode()
        val open = PendingIntent.getActivity(
            c, id, viewIntent(c, uri, type),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        b.setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(name)
            .setContentText(l.getString(R.string.download_saved))
            .setShowWhen(true)
            .setAutoCancel(true)
            .setContentIntent(open)
        NoticeGroup.join(b)
        LockScreen.private(c, b, l.getString(R.string.lock_download))
        try {
            nm.notify(TAG, id, b.build())
            NoticeGroup.update(c)
        } catch (_: SecurityException) {
            // No permission (Android 13+): the app's own note still says it.
        }
    }
}
