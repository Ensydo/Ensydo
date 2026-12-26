package com.ensydo.nativeapp.reminders

import android.app.DownloadManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.OffMain

/**
 * An attachment saved to Downloads (the Capacitor app's `DownloadNotice`): its name, and a tap opens
 * it in the app for its type, or the phone's Downloads when there's none. So a download that ends
 * once the app was left is told too. Quiet, with no file name on the lock screen.
 */
// @feature:attachments.download-share
object DownloadNotice {
    const val TAG = "download"

    /** (Not that app's `downloads`: the move takes its channels away, [com.ensydo.nativeapp.movein.OldJobs].) */
    const val CHANNEL = "saved_files"

    /** How often the account went ([clear]). */
    private var clears = 0

    /** A save starts: what [show] takes to tell its end. */
    @Synchronized
    fun turn(): Int = clears

    /** Signed out: none stays on screen, and a save still under way isn't told any more. */
    @Synchronized
    fun clear(c: Context) {
        clears++
        NoticeGroup.cancel(c) { it.tag == TAG }
    }

    /**
     * Tells that [name] ([mime]) is in Downloads, as [uri], unless the account it was saved in has
     * gone since the save's [turn]. Not with notifications or this channel off (the group's summary
     * would show on its own). Off the main thread.
     */
    @Synchronized
    fun show(c: Context, uri: Uri, name: String, mime: String, turn: Int) {
        OffMain.check("DownloadNotice.show")
        if (turn != clears) return
        c.getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(CHANNEL, c.getString(R.string.channel_downloads), NotificationManager.IMPORTANCE_LOW))
        if (!NotifyAsk.shows(c, CHANNEL)) return
        val id = uri.hashCode()
        val b = Notification.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(name)
            .setContentText(c.getString(R.string.download_saved))
            .setShowWhen(true)
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c, id, open(c, uri, mime), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        Notices.lockScreen(c, b, R.string.lock_download)
        NoticeGroup.post(c, TAG, id, b)
    }

    internal fun open(c: Context, uri: Uri, mime: String): Intent {
        val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        if (view.resolveActivity(c.packageManager) != null) return view
        return Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
