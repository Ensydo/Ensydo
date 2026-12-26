package com.ensydo.nativeapp.movein

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.work.WorkManager
import com.ensydo.nativeapp.AppId

/**
 * What Android still holds of the Capacitor app's after the update: its background jobs and its
 * watchdog's alarm, whose classes are gone, and the notification channels nothing here uses.
 * After an undo that app makes all of them again (docs/native-switch.md, "What the two share"),
 * and Android gives a channel made again the person's settings back.
 */
internal object OldJobs {
    /** `BackgroundWork`'s names there. */
    val WORK = listOf("ensydo-sync", "ensydo-now")

    /** `backup` too: silent there, so this app's has another name ([com.ensydo.nativeapp.backup.BackupNotice]). */
    val CHANNELS = listOf("background", "problems", "backup", "downloads")

    /** Off the main thread. Never in the move's way: what fails here only wakes the app for nothing. */
    fun stop(c: Context, id: String = c.packageName) {
        // Beside the Capacitor app these are this app's own names, or nobody's.
        if (id != AppId.CAPACITOR) return
        try {
            val wm = WorkManager.getInstance(c)
            for (name in WORK) wm.cancelUniqueWork(name)
            watchdog(c, PendingIntent.FLAG_NO_CREATE)?.let {
                c.getSystemService(AlarmManager::class.java).cancel(it)
                // Without this, that app would take its alarm for set after an undo.
                it.cancel()
            }
            val nm = c.getSystemService(NotificationManager::class.java)
            for (channel in CHANNELS) nm.deleteNotificationChannel(channel)
        } catch (e: Exception) {
            Log.w("EnsydoMove", "the old app's jobs stay: ${e::class.simpleName}")
        }
    }

    /** As its `Watchdog` made it. */
    internal fun watchdog(c: Context, flag: Int): PendingIntent? =
        PendingIntent.getBroadcast(
            c, 1, Intent("com.ensydo.app.WATCHDOG").setClassName(c, "com.ensydo.app.ReminderReceiver"), PendingIntent.FLAG_IMMUTABLE or flag,
        )
}
