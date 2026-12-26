package com.ensydo.nativeapp.reminders

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.ensydo.nativeapp.MainActivity
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.screens.updates.Notice
import com.ensydo.nativeapp.screens.updates.NoticeWords
import org.json.JSONArray
import org.json.JSONObject

/**
 * What others did in shared lists, while the app isn't in view (the web's `ActivityWatch.svelte`
 * `tellAll`, the Capacitor app's ActivityNotice): live news each its own notification, one per
 * task (a burst of comments shows as its latest), on the activity channel; what a catch-up
 * brought late, one quiet summary ("12 updates while you were away") on a channel that doesn't
 * alert, counting what it told before. A tap opens the task (its link, through the app's links);
 * a tap or a swipe marks its news seen on every device (the web's `notificationclick`, `notificationclose`).
 * Which and how they read is the core's ([Notice], notices.rs) and [NoticeWords]; this only posts.
 */
// @feature:updates.shared-notices
object ActivityNotices {
    const val CHANNEL = "activity"
    const val QUIET_CHANNEL = "activity_quiet"

    /** The notifications' tag; each one's id is its task's (the summary's [AWAY]'s). */
    const val TAG = "activity"
    private const val AWAY = "activity:away"

    /** How many the away summary counts, kept over runs (it replaces the one before). */
    private const val PREFS = "ensydo-activity"
    private const val AWAY_COUNT = "away-count"

    /** Signed out: no news about others left on screen, and the away count starts over. */
    fun clear(c: Context) {
        val nm = c.getSystemService(NotificationManager::class.java)
        for (n in nm.activeNotifications) if (n.tag == TAG) nm.cancel(n.tag, n.id)
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit()
    }

    fun channels(c: Context) {
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, c.getString(R.string.channel_activity), NotificationManager.IMPORTANCE_DEFAULT))
        nm.createNotificationChannel(NotificationChannel(QUIET_CHANNEL, c.getString(R.string.channel_activity_quiet), NotificationManager.IMPORTANCE_LOW))
    }

    /** Posts [events] (not told yet); off the main thread. */
    fun post(c: Context, events: List<Notice>) {
        OffMain.check("ActivityNotices.post")
        if (events.isEmpty() || NotifyAsk.off(c)) return
        channels(c)
        val r = c.resources
        // (The core says which is live: those alone, the rest under the summary.)
        val late = ArrayList<Notice>()
        for (n in events) {
            if (!n.live) {
                late += n
                continue
            }
            val id = n.taskId.hashCode()
            val b = builder(c, CHANNEL, NoticeWords.title(r, n), NoticeWords.body(r, n))
                .setWhen(n.at)
                .setContentIntent(open(c, n.link, id, told(listOf(n))))
                .setDeleteIntent(AlarmReceiver.activitySeen(c, told(listOf(n)), id))
            Notices.notify(c, TAG, id, b.build())
        }
        if (late.isNotEmpty()) {
            val prefs = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val shown = c.getSystemService(NotificationManager::class.java).activeNotifications
                .any { it.tag == TAG && it.id == AWAY.hashCode() }
            // Counting what the summary on screen told already; a new one starts over.
            val count = (if (shown) prefs.getInt(AWAY_COUNT, 0) else 0) + late.size
            prefs.edit().putInt(AWAY_COUNT, count).apply()
            val b = builder(c, QUIET_CHANNEL, NoticeWords.awayTitle(r, count), NoticeWords.awayBody(r, late))
                .setOnlyAlertOnce(true)
                .setContentIntent(Notices.open(c, AWAY.hashCode()) { TapSeen.news(it, told(late)) })
                .setDeleteIntent(AlarmReceiver.activitySeen(c, told(late), AWAY.hashCode()))
            Notices.notify(c, TAG, AWAY.hashCode(), b.build())
        }
    }

    /** Where [events]' records are, for a tap or a swipe to mark seen (the core takes each space's furthest). */
    private fun told(events: List<Notice>): JSONArray {
        val a = JSONArray()
        for (n in events) n.told?.let { a.put(JSONObject().put("space", it.space).put("seq", it.seq)) }
        return a
    }

    /** A task opened in the app, or its news seen on another device: its notification goes. */
    fun cancel(c: Context, taskId: String) {
        c.getSystemService(NotificationManager::class.java).cancel(TAG, taskId.hashCode())
    }

    private fun builder(c: Context, channel: String, title: String, body: String): Notification.Builder {
        val b = Notification.Builder(c, channel)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setShowWhen(true)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_SOCIAL)
        Notices.lockScreen(c, b, R.string.lock_activity)
        return b
    }

    /** Opens the app at the task's link (MainActivity's VIEW intents); the app alone without one. */
    private fun open(c: Context, link: String, code: Int, told: JSONArray): PendingIntent {
        if (link.isEmpty()) return Notices.open(c, code) { TapSeen.news(it, told) }
        val i = Intent(Intent.ACTION_VIEW, Uri.parse(link), c, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        return PendingIntent.getActivity(c, code, TapSeen.news(i, told), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
}
