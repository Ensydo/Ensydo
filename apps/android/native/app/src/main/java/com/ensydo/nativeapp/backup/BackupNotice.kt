package com.ensydo.nativeapp.backup

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.text.format.Formatter
import android.util.Log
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
    internal const val RESULT_ID = 2
    internal const val SAVED_ID = 3
    internal const val PROGRESS_TAG = "backup-progress"

    /** Silent: the backup under way, and how it went. */
    internal const val RUNNING = "backup-progress"

    private fun quiet(c: Context, title: Int): Notification.Builder {
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(RUNNING, c.getString(R.string.channel_backup_running), NotificationManager.IMPORTANCE_LOW))
        return Notification.Builder(c, RUNNING)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(c.getString(title))
            .setContentIntent(Notices.open(c, TAG.hashCode()))
    }

    /** "Backing up…" with its bar and "12 MB of 230 MB" ([at] null: its size isn't known yet). Only [BackupHoldWork] shows it. */
    internal fun progress(c: Context, at: BackupProgress?) {
        OffMain.check("BackupNotice.progress")
        val b = quiet(c, R.string.backup_running)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_PROGRESS)
        if (at != null && at.total > 0) {
            b.setProgress(1000, (at.done * 1000 / at.total).toInt(), false).setSubText(progressText(c, at))
        } else {
            b.setProgress(0, 0, true)
        }
        try {
            c.getSystemService(NotificationManager::class.java).notify(PROGRESS_TAG, ID, b.build())
        } catch (e: SecurityException) {
            // No permission to post notifications: Settings shows it.
            Log.w("EnsydoBackup", "the backup's progress couldn't show: ${e::class.simpleName}")
        }
    }

    internal fun progressText(c: Context, at: BackupProgress): String =
        c.getString(R.string.backup_progress, Formatter.formatShortFileSize(c, at.done), Formatter.formatShortFileSize(c, at.total))

    internal fun progressGone(c: Context) = c.getSystemService(NotificationManager::class.java).cancel(PROGRESS_TAG, ID)

    /** The folder's backup failed; the next one saved takes it away. Off the main thread. */
    internal fun failed(c: Context) {
        OffMain.check("BackupNotice.failed")
        NoticeGroup.post(c, TAG, RESULT_ID, quiet(c, R.string.backup_failed_title).setContentText(c.getString(R.string.backup_failed_body)).setAutoCancel(true), plain = true)
    }

    /** The folder's backup is saved, said for a moment after a [long] one. Off the main thread. */
    internal fun saved(c: Context, bytes: Long, long: Boolean) {
        OffMain.check("BackupNotice.saved")
        notFailed(c)
        if (!long) return
        // Not in the group: Android takes it away by itself, and the group's summary would stay.
        val b = quiet(c, R.string.backup_saved).setContentText(Formatter.formatShortFileSize(c, bytes)).setAutoCancel(true).setTimeoutAfter(15_000)
        try {
            c.getSystemService(NotificationManager::class.java).notify(TAG, SAVED_ID, b.build())
        } catch (e: SecurityException) {
            Log.w("EnsydoBackup", "the saved backup couldn't show: ${e::class.simpleName}")
        }
    }

    /** A backup was saved: an earlier one's failure needn't be told any more. */
    internal fun notFailed(c: Context) = NoticeGroup.cancel(c) { it.tag == TAG && it.id == RESULT_ID }

    /** The folder was let go (Stop backing up, a log-out): nothing about its backups stays. */
    internal fun clear(c: Context) {
        NoticeGroup.cancel(c) { it.tag == TAG }
        c.getSystemService(NotificationManager::class.java).cancel(TAG, SAVED_ID)
    }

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
        // Without the folder's name: on the lock screen, and while the app's lock hides what notices say.
        b.setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(Notification.Builder(c, channel).setSmallIcon(R.drawable.ic_stat_ensydo).setContentTitle(c.getString(R.string.backup_lost_title)).build())
        NoticeGroup.post(c, TAG, ID, b)
        BackupFolder.setToldLost(c)
    }
}
