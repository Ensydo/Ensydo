package com.ensydo.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONException
import org.json.JSONObject

/**
 * Makes sure reminders can't go stale without anyone noticing. Every few hours (an inexact alarm,
 * armed again on every refresh) it schedules the background work again (in case Android dropped
 * it), arms the next reminder, and tells the user when something is wrong:
 *
 * - no snapshot for STALE_DAYS: neither the app nor the background run has worked for days
 *   (the run writes one even offline), so new or changed tasks aren't reminded of;
 * - signed out: the background run got a 401, so nothing new arrives from other devices.
 *
 * Reminders already in the snapshot keep firing either way.
 */
object Watchdog {

    const val CHECK = "com.ensydo.app.WATCHDOG"
    private const val CHANNEL = "problems"
    const val TAG = "problem"
    private const val STALE_ID = 1
    private const val SIGNED_OUT_ID = 2
    const val STALE_DAYS = 2
    private const val DAY_MS = 24 * 60 * 60 * 1000L
    private const val EVERY_MS = 6 * 60 * 60 * 1000L

    private fun intent(c: Context, flags: Int): PendingIntent? {
        val i = Intent(c, ReminderReceiver::class.java).setAction(CHECK)
        return PendingIntent.getBroadcast(c, 1, i, PendingIntent.FLAG_IMMUTABLE or flags)
    }

    /** Arms the check if it isn't armed yet. */
    fun ensure(c: Context) {
        if (intent(c, PendingIntent.FLAG_NO_CREATE) != null) return
        arm(c)
    }

    private fun arm(c: Context) {
        c.getSystemService(AlarmManager::class.java)
            .setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + EVERY_MS, intent(c, PendingIntent.FLAG_UPDATE_CURRENT)!!)
    }

    fun cancel(c: Context) {
        intent(c, PendingIntent.FLAG_NO_CREATE)?.let { pi ->
            c.getSystemService(AlarmManager::class.java).cancel(pi)
            pi.cancel()
        }
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.cancel(TAG, STALE_ID)
        nm.cancel(TAG, SIGNED_OUT_ID)
        NoticeGroup.update(c)
    }

    /** The alarm went off. */
    fun check(c: Context) {
        BackgroundWork.schedule(c, stalled(c))
        Reminders.arm(c)
        // Logged out (or never logged in) on purpose: nothing to watch.
        if (!Store.snapshot(c).has("today")) return
        val prefs = Store.prefs(c)
        val now = System.currentTimeMillis()
        val at = prefs.getLong("snapshotAt", now)
        val told = prefs.getLong("staleTold", 0)
        if (now - at > STALE_DAYS * DAY_MS && now - told > DAY_MS) {
            val l = Lang.of(c)
            show(c, STALE_ID, l.getString(R.string.stale_title), l.getString(R.string.stale_body, ((now - at) / DAY_MS).toInt()))
            prefs.edit().putLong("staleTold", now).apply()
        }
        arm(c)
    }

    /**
     * Whether the periodic background run seems stuck: none for 6 hours (it runs every 15 minutes
     * while Android lets it), or the last one lies in the future (the clock went back), and it
     * wasn't renewed in the last 6 hours already.
     */
    fun stalled(c: Context): Boolean {
        val now = System.currentTimeMillis()
        val at = try {
            Store.prefs(c).getString("lastRun", null)?.let { JSONObject(it).optLong("at") } ?: 0
        } catch (_: JSONException) {
            0 // no run known
        }
        val renewed = Store.prefs(c).getLong("workRenewed", 0)
        val late = at == 0L || at > now + 60_000 || now - at > EVERY_MS
        val recently = renewed <= now && now - renewed < EVERY_MS
        return late && !recently
    }

    /** A new snapshot: whatever was stale isn't any more. */
    fun fresh(c: Context) {
        Store.prefs(c).edit().putLong("snapshotAt", System.currentTimeMillis()).remove("staleTold").apply()
        val nm = c.getSystemService(NotificationManager::class.java)
        if (nm.activeNotifications.any { it.tag == TAG && it.id == STALE_ID }) {
            nm.cancel(TAG, STALE_ID)
            NoticeGroup.update(c)
        }
        ensure(c)
    }

    /** The background run's sync was refused (401): told once, until a sync works again. */
    fun signedOut(c: Context, out: Boolean) {
        val was = Store.prefs(c).getBoolean("signedOut", false)
        Store.prefs(c).edit().putBoolean("signedOut", out).apply()
        if (!out) {
            c.getSystemService(NotificationManager::class.java).cancel(TAG, SIGNED_OUT_ID)
            if (was) NoticeGroup.update(c)
            return
        }
        if (was) return
        val l = Lang.of(c)
        show(c, SIGNED_OUT_ID, l.getString(R.string.signed_out_title), l.getString(R.string.signed_out_body))
    }

    private fun show(c: Context, id: Int, title: String, body: String) {
        val l = Lang.of(c)
        val nm = c.getSystemService(NotificationManager::class.java)
        val b = if (Build.VERSION.SDK_INT >= 26) {
            val ch = NotificationChannel(CHANNEL, l.getString(R.string.channel_problems), NotificationManager.IMPORTANCE_DEFAULT)
            ch.description = l.getString(R.string.channel_problems_desc)
            nm.createNotificationChannel(ch)
            Notification.Builder(c, CHANNEL)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(c)
        }
        b.setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(MainActivity.openIntent(c, null, 7400 + id))
        NoticeGroup.join(b)
        try {
            nm.notify(TAG, id, b.build())
            NoticeGroup.update(c)
        } catch (_: SecurityException) {
            // No permission to post notifications: the health check in Settings shows it.
        }
    }
}
