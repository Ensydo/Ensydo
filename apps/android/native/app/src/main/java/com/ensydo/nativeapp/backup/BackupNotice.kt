package com.ensydo.nativeapp.backup

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import com.ensydo.nativeapp.AppId
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.reminders.NoticeGroup
import com.ensydo.nativeapp.reminders.Notices

/**
 * The daily backup can't reach its folder any more ([BackupFolder.lost]): deleted, or the app's
 * access taken away. On a phone without a server those backups are the only copy, so it says so
 * once per folder (the desktop's "a notification says it", local-mode.svelte.ts), until a folder is
 * picked again; a tap opens the app, whose Settings › Backup says it too.
 */
// @feature:backup.auto-folder
object BackupNotice {
    /**
     * As the Capacitor app's update not its `backup` channel, which is silent: an app can't make an
     * existing channel louder.
     */
    internal fun channel(id: String) = if (id == AppId.CAPACITOR) "backup-stopped" else "backup"

    const val TAG = "backup"
    private const val ID = 1

    /** Tells that [name]'s backups stopped, unless it was told already. Off the main thread. */
    fun lost(c: Context, name: String) {
        OffMain.check("BackupNotice.lost")
        if (BackupFolder.toldLost(c)) return
        val nm = c.getSystemService(NotificationManager::class.java)
        val channel = channel(c.packageName)
        nm.createNotificationChannel(NotificationChannel(channel, c.getString(R.string.channel_backup), NotificationManager.IMPORTANCE_DEFAULT))
        val body = c.getString(R.string.backup_lost_body, name)
        val b = Notification.Builder(c, channel)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(c.getString(R.string.backup_lost_title))
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_ERROR)
            .setContentIntent(Notices.open(c, TAG.hashCode()))
        NoticeGroup.post(c, TAG, ID, b)
        BackupFolder.setToldLost(c)
    }
}
