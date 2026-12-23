package com.ensydo.nativeapp.backup

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.reminders.Notices

/**
 * The daily backup can't reach its folder any more ([BackupFolder.lost]): deleted, or the app's
 * access taken away. On a phone without a server those backups are the only copy, so it says so
 * once per folder (the desktop's "a notification says it", local-mode.svelte.ts), until a folder is
 * picked again; a tap opens the app, whose Settings › Backup says it too.
 */
// @feature:backup.auto-folder
object BackupNotice {
    const val CHANNEL = "backup"
    const val TAG = "backup"
    private const val ID = 1

    /** Tells that [name]'s backups stopped, unless it was told already. Off the main thread. */
    fun lost(c: Context, name: String) {
        OffMain.check("BackupNotice.lost")
        if (BackupFolder.toldLost(c)) return
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, c.getString(R.string.channel_backup), NotificationManager.IMPORTANCE_DEFAULT))
        val body = c.getString(R.string.backup_lost_body, name)
        val n = Notification.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(c.getString(R.string.backup_lost_title))
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_ERROR)
            .setContentIntent(Notices.open(c, TAG.hashCode()))
            .build()
        Notices.notify(c, TAG, ID, n)
        BackupFolder.setToldLost(c)
    }
}
