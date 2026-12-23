package com.ensydo.nativeapp.capture

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import com.ensydo.nativeapp.MainActivity
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.reminders.ReminderActions
import java.util.concurrent.Executors

/**
 * The quick-add notification (capture.quick-add-notification, the Capacitor app's QuickAdd.kt): a
 * silent notification that stays, with a New task reply field, to add a task to the Inbox without
 * opening the app. The typed title goes to the core's `add` ([ReminderActions.add]: the app's core
 * when it's open, else one of its own), off the main thread. On by default; Settings ›
 * Notifications turns it off. Swiped away (Android 14 lets an ongoing one go), it comes back.
 */
// @feature:capture.quick-add-notification
object QuickAddNotice {
    private const val TAG = "EnsydoQuickAdd"
    private const val PREFS = "ensydo-quick-add"
    private const val ON = "on"
    const val CHANNEL = "quick-add"
    const val ID = 7302
    const val KEY_TEXT = "title"
    const val ADD = "com.ensydo.nativeapp.QUICK_ADD"
    const val DISMISSED = "com.ensydo.nativeapp.QUICK_ADD_DISMISSED"

    /** Whether it's on (the default). */
    fun on(c: Context): Boolean = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(ON, true)

    /** Settings' switch: kept, then shown or taken away. Off the main thread. */
    fun set(c: Context, on: Boolean) {
        OffMain.check("QuickAddNotice.set")
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(ON, on).commit()
        refresh(c)
    }

    /** Shown when it's on and someone is signed in, else taken away. Off the main thread. */
    fun refresh(c: Context, failed: Boolean = false) {
        OffMain.check("QuickAddNotice.refresh")
        if (!on(c) || DeviceKeys(c).session() == null) return cancel(c)
        val nm = c.getSystemService(NotificationManager::class.java)
        try {
            nm.notify(ID, build(c, failed))
        } catch (e: SecurityException) {
            // No permission to post notifications.
            Log.w(TAG, "the quick-add notification couldn't show: ${e::class.simpleName}")
        }
    }

    /** Taken away (signed out, or off). */
    fun cancel(c: Context) {
        c.getSystemService(NotificationManager::class.java).cancel(ID)
    }

    /** The notification; [failed]: the last title couldn't be saved, it says so. */
    fun build(c: Context, failed: Boolean = false): Notification {
        val nm = c.getSystemService(NotificationManager::class.java)
        // Default importance, but silent: among the others at the top, not under "Silent".
        val ch = NotificationChannel(CHANNEL, c.getString(R.string.channel_quick_add), NotificationManager.IMPORTANCE_DEFAULT)
        ch.setShowBadge(false)
        ch.setSound(null, null)
        ch.enableVibration(false)
        nm.createNotificationChannel(ch)
        // A reply field must be mutable: Android writes the text into the intent.
        val reply = PendingIntent.getBroadcast(
            c, 2, Intent(c, QuickAddReceiver::class.java).setAction(ADD), PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val input = RemoteInput.Builder(KEY_TEXT).setLabel(c.getString(R.string.quick_add_placeholder)).build()
        val delete = PendingIntent.getBroadcast(
            c, 4, Intent(c, QuickAddReceiver::class.java).setAction(DISMISSED), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val open = PendingIntent.getActivity(
            c, 3, Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return Notification.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(c.getString(R.string.new_task))
            .setContentText(c.getString(if (failed) R.string.quick_add_failed else R.string.quick_add_placeholder))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setDeleteIntent(delete)
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, c.getString(R.string.new_task), reply).addRemoteInput(input).build())
            .build()
    }
}

/**
 * The quick-add notification's reply ([QuickAddNotice.ADD]) and its swipe ([QuickAddNotice.DISMISSED]),
 * and what shows it again after a restart or an update. The work runs on a thread of its own.
 */
class QuickAddReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val c = context.applicationContext
        val text = if (intent.action == QuickAddNotice.ADD) {
            RemoteInput.getResultsFromIntent(intent)?.getCharSequence(QuickAddNotice.KEY_TEXT)?.toString()?.trim()
        } else {
            null
        }
        val result = goAsync()
        worker.execute {
            try {
                val added = text.isNullOrEmpty() || runCatching { ReminderActions.add(c, text) }.getOrDefault(false)
                // Posted again, which also ends the reply field's spinner.
                QuickAddNotice.refresh(c, failed = !added)
            } finally {
                result.finish()
            }
        }
    }

    private companion object {
        val worker = Executors.newSingleThreadExecutor { Thread(it, "ensydo-quick-add").apply { isDaemon = true } }
    }
}
