package com.ensydo.nativeapp.reminders

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.NetworkInfo
import android.os.SystemClock
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.OffMain

/**
 * Reminders must not go stale without anyone noticing while the app is closed, as the Capacitor
 * app's Watchdog says it (cDZx4aQq): no sync ran for [STALE_DAYS] days though there's a network
 * (told at most once a day), or the server refused the session (told once a week). A sync that ran
 * and failed, as when the server can't be reached, is nothing to tell ([ran]): the next one tries
 * again. The next sync that works, in the background or in the app, takes both back. Reminders
 * already on the phone keep ringing either way.
 *
 * Looked at every six hours by an inexact alarm ([check]), not by the background sync itself,
 * which may be what doesn't run. Watched only while that sync is set ([SyncWork.schedule],
 * [SyncWork.cancel]): never for a local profile or signed out. Everything here off the main thread.
 */
// @feature:reminders.notifications
object SyncNotice {
    /** Not the Capacitor app's `problems`, which the move takes away ([com.ensydo.nativeapp.movein.OldJobs]). */
    internal const val CHANNEL = "sync-problems"
    internal const val TAG = "sync-problem"
    private const val STALE_ID = 1
    private const val SIGNED_OUT_ID = 2

    private const val PREFS = "ensydo-sync-notice"

    /** The last sync that ran, or since when it's watched. */
    private const val KEY_SYNCED = "syncedAt"
    private const val KEY_TOLD = "staleTold"

    /** The last sync that worked, for the account menu. */
    private const val KEY_GOOD = "goodAt"

    /** When the last background run started, and how it ended (a [BackgroundSync.Outcome]'s name). */
    private const val KEY_RUN = "runAt"
    private const val KEY_RUN_END = "runEnd"
    private const val KEY_TRIED = "tried"

    /** When the ended session was told; there until a sync works. */
    private const val KEY_OUT = "signedOut"

    const val STALE_DAYS = 2
    private const val HOUR_MS = 60 * 60_000L
    private const val DAY_MS = 24 * HOUR_MS
    private const val OUT_AGAIN_MS = 7 * DAY_MS
    private const val EVERY_MS = 6 * HOUR_MS

    /** A sync that ran is written down this often at most (each edit's push is one). */
    private const val NOTED_MS = 10 * 60_000L

    internal fun prefs(c: Context) = c.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** The background sync is set: watched from now on, if it isn't yet. */
    @Synchronized
    fun watch(c: Context) {
        OffMain.check("SyncNotice.watch")
        val p = prefs(c)
        if (!p.contains(KEY_SYNCED)) p.edit().putLong(KEY_SYNCED, System.currentTimeMillis()).apply()
        ensure(c)
    }

    /** The alarm set again when it's gone (a restart), while watched. */
    @Synchronized
    fun ensure(c: Context) {
        if (prefs(c).contains(KEY_SYNCED) && AlarmReceiver.syncCheckSet(c) == null) arm(c)
    }

    private fun arm(c: Context) {
        c.getSystemService(AlarmManager::class.java)
            .setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + EVERY_MS, AlarmReceiver.syncCheck(c))
    }

    /** No background sync any more (signed out, turned off): nothing to watch, what was told goes. */
    @Synchronized
    fun stop(c: Context) {
        AlarmReceiver.syncCheckSet(c)?.let { set: PendingIntent ->
            c.getSystemService(AlarmManager::class.java).cancel(set)
            set.cancel()
        }
        prefs(c).edit().clear().apply()
        takeBack(c, STALE_ID)
        takeBack(c, SIGNED_OUT_ID)
    }

    /** A sync worked. */
    @Synchronized
    fun synced(c: Context) {
        noted(c, KEY_TOLD, KEY_OUT)
        val p = prefs(c)
        if (p.contains(KEY_SYNCED)) p.edit().putLong(KEY_GOOD, System.currentTimeMillis()).apply()
    }

    /** When a sync last worked here, in the app or in the background; null: none yet. */
    // @feature:sync.status
    fun lastGood(c: Context): Long? {
        OffMain.check("SyncNotice.lastGood")
        return prefs(c).getLong(KEY_GOOD, 0).takeIf { it > 0 }
    }

    /** A background run that started [at] ended with [end]. */
    // @feature:reminders.device-health
    @Synchronized
    fun ranInBackground(c: Context, at: Long, end: BackgroundSync.Outcome) {
        val p = prefs(c)
        // (Signed out meanwhile, or turned off: nothing is kept.)
        if (p.contains(KEY_SYNCED)) p.edit().putLong(KEY_RUN, at).putString(KEY_RUN_END, end.name).apply()
    }

    /** The background sync's last run; null while it isn't set. */
    @Synchronized
    fun background(c: Context): BackgroundRuns? {
        val p = prefs(c)
        if (!p.contains(KEY_SYNCED)) return null
        val end = BackgroundSync.Outcome.entries.firstOrNull { it.name == p.getString(KEY_RUN_END, null) }
        return BackgroundRuns(end?.let { p.getLong(KEY_RUN, 0) to it })
    }

    /**
     * A sync ran and failed (offline, the server away, an error of its): what syncs isn't stuck, so
     * the count of days starts again, as in the Capacitor app. That the session ended stays told.
     */
    fun ran(c: Context) = noted(c, KEY_TOLD)

    /** A sync ran: what [over] says was told is over. */
    @Synchronized
    private fun noted(c: Context, vararg over: String) {
        OffMain.check("SyncNotice.noted")
        val p = prefs(c)
        // Not watched: signed out meanwhile, or no background sync.
        if (!p.contains(KEY_SYNCED)) return
        val now = System.currentTimeMillis()
        val told = over.filter { p.contains(it) }
        if (told.isEmpty() && !p.contains(KEY_TRIED) && now - p.getLong(KEY_SYNCED, 0) in 0 until NOTED_MS) return
        p.edit().putLong(KEY_SYNCED, now).remove(KEY_TRIED).apply { told.forEach { remove(it) } }.apply()
        if (KEY_TOLD in told) takeBack(c, STALE_ID)
        if (KEY_OUT in told) takeBack(c, SIGNED_OUT_ID)
    }

    /**
     * The server refused the session (401) with the app closed or off screen. Told again only after
     * a week without a sync that works: a restart takes notifications away. One that couldn't show
     * (not allowed) isn't told yet.
     */
    @Synchronized
    fun refused(c: Context) {
        val p = prefs(c)
        val now = System.currentTimeMillis()
        if (!p.contains(KEY_SYNCED) || now - p.getLong(KEY_OUT, 0) in 0..OUT_AGAIN_MS) return
        if (show(c, SIGNED_OUT_ID, c.getString(R.string.sync_signed_out_title), c.getString(R.string.sync_signed_out_body))) {
            p.edit().putLong(KEY_OUT, now).apply()
        }
    }

    /**
     * Whether a sync should get through: a network with internet, as the job itself waits for, or
     * one that Android keeps from the app in the background (Data Saver, background data off),
     * which looks like none but is a reason to tell. Without a network nothing is wrong.
     */
    internal fun online(c: Context): Boolean {
        val cm = c.getSystemService(ConnectivityManager::class.java)
        val net = cm.activeNetwork
        if (net != null) return cm.getNetworkCapabilities(net)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
        // (Deprecated, but nothing else says that there is one and it's blocked.)
        @Suppress("DEPRECATION")
        return cm.activeNetworkInfo?.detailedState == NetworkInfo.DetailedState.BLOCKED
    }

    /** The alarm went off ([online]: see there). */
    @Synchronized
    fun check(c: Context, online: Boolean = online(c)) {
        OffMain.check("SyncNotice.check")
        val p = prefs(c)
        if (!p.contains(KEY_SYNCED)) return
        // In case Android dropped it; one that's there stays.
        SyncWork.schedule(c)
        arm(c)
        val now = System.currentTimeMillis()
        val at = p.getLong(KEY_SYNCED, now)
        // The clock went back: counted from here.
        if (at > now) p.edit().putLong(KEY_SYNCED, now).apply()
        if (!online || p.contains(KEY_OUT) || now - at <= STALE_DAYS * DAY_MS) return
        // Perhaps back online only just now: a sync gets its chance until the next look.
        if (now - p.getLong(KEY_TRIED, 0) !in 0..DAY_MS) {
            p.edit().putLong(KEY_TRIED, now).apply()
            SyncWork.renew(c)
            return
        }
        if (now - p.getLong(KEY_TOLD, 0) in 0..DAY_MS) return
        p.edit().putLong(KEY_TOLD, now).putLong(KEY_TRIED, now).apply()
        val days = ((now - at) / DAY_MS).toInt()
        show(c, STALE_ID, c.getString(R.string.sync_stale_title), c.getString(R.string.sync_stale_body, days))
    }

    private fun takeBack(c: Context, id: Int) = NoticeGroup.cancel(c) { it.tag == TAG && it.id == id }

    /** Whether it could show. */
    private fun show(c: Context, id: Int, title: String, body: String): Boolean {
        val channel = NotificationChannel(CHANNEL, c.getString(R.string.channel_sync_problems), NotificationManager.IMPORTANCE_DEFAULT)
        channel.description = c.getString(R.string.channel_sync_problems_desc)
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(channel)
        // (Posting without the permission fails without a word.)
        if (!nm.areNotificationsEnabled()) return false
        val b = Notification.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_ERROR)
            .setContentIntent(Notices.open(c, TAG.hashCode() + id))
        return NoticeGroup.post(c, TAG, id, b, plain = true)
    }
}
