package com.ensydo.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.text.format.Formatter

/**
 * A backup into the folder (BackupFolderPlugin) that takes a while: a notification with its
 * progress, held by a foreground service so Android doesn't freeze or kill the app while the
 * user is elsewhere (the web code writes the file, so the app has to keep running). Started with
 * the backup (BackupFolderPlugin.create); Android holds its notification back for ~10 s, so
 * quick backups never show it.
 */
class BackupService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val n = BackupNotice.progress(this, 0, 0)
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(BackupNotice.PROGRESS_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                startForeground(BackupNotice.PROGRESS_ID, n)
            }
        } catch (_: Exception) {
            // Not allowed now (the app went to the background meanwhile).
            stopSelf()
        }
        return START_NOT_STICKY
    }

    /** Android 15's daily limit for data sync services: the backup goes on without it. */
    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf()
    }
}

object BackupNotice {
    /** Its own: 7302 is quick add's notification, 7303 its question (QuickAdd). */
    const val PROGRESS_ID = 7304
    private const val RESULT_ID = 7303
    /** The result stacks with our other notices (NoticeGroup); the running notice doesn't. */
    const val RESULT_TAG = "backup"
    private const val CHANNEL = "backup"

    private fun builder(c: Context): Notification.Builder {
        val l = Lang.of(c)
        val b = if (Build.VERSION.SDK_INT >= 26) {
            val ch = NotificationChannel(CHANNEL, l.getString(R.string.channel_backup), NotificationManager.IMPORTANCE_LOW)
            c.getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
            Notification.Builder(c, CHANNEL)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(c).setPriority(Notification.PRIORITY_LOW)
        }
        return b.setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentIntent(MainActivity.openIntent(c, null, PROGRESS_ID))
    }

    /** "Backing up… 12 MB of 230 MB", with its bar (`total` 0: not known yet). */
    fun progress(c: Context, done: Long, total: Long): Notification {
        val l = Lang.of(c)
        val b = builder(c)
            .setContentTitle(l.getString(R.string.backup_running))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_PROGRESS)
        if (total > 0) {
            val d = done.coerceIn(0, total)
            b.setProgress(1000, (d * 1000 / total).toInt(), false)
                .setSubText(l.getString(R.string.backup_progress, Formatter.formatShortFileSize(c, d), Formatter.formatShortFileSize(c, total)))
        } else {
            b.setProgress(0, 0, true)
        }
        return b.build()
    }

    /**
     * A backup starts: the service, while the app is still in front (Android refuses it from the
     * background, and then freezes the app with the backup half written). Android shows its
     * notification only after about 10 s, so quick backups pass unseen. False when it couldn't start.
     */
    fun start(c: Context): Boolean {
        val i = Intent(c, BackupService::class.java)
        return try {
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i) else c.startService(i)
            true
        } catch (_: Exception) {
            false
        }
    }

    /** The bar, while the service runs. */
    fun update(c: Context, done: Long, total: Long) {
        post(c, PROGRESS_ID, progress(c, done, total))
    }

    /**
     * The backup is over: the service and its notification go. `bytes` null means it failed,
     * which is always told; a saved one only after a `long` backup, whose progress was seen.
     */
    fun finish(c: Context, bytes: Long?, long: Boolean) {
        c.stopService(Intent(c, BackupService::class.java))
        c.getSystemService(NotificationManager::class.java).cancel(PROGRESS_ID)
        if (bytes != null && !long) return
        val l = Lang.of(c)
        val b = builder(c).setAutoCancel(true).setShowWhen(true)
        if (bytes != null) {
            b.setContentTitle(l.getString(R.string.backup_saved))
                .setContentText(Formatter.formatShortFileSize(c, bytes))
            if (Build.VERSION.SDK_INT >= 26) b.setTimeoutAfter(15_000)
        } else {
            b.setContentTitle(l.getString(R.string.backup_failed))
                .setContentText(l.getString(R.string.backup_failed_body))
        }
        post(c, RESULT_ID, NoticeGroup.join(b).build(), RESULT_TAG)
        NoticeGroup.update(c)
    }

    fun post(c: Context, id: Int, n: Notification, tag: String? = null) {
        try {
            c.getSystemService(NotificationManager::class.java).notify(tag, id, n)
        } catch (_: SecurityException) {
            // Notifications not allowed: the app shows the progress itself.
        }
    }
}
