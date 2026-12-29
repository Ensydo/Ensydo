package com.ensydo.nativeapp.reminders

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.shared.Alarms
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * One stack for the app's notifications, as the Capacitor app's NoticeGroup (JIiQEx9c, pdCvJv0l):
 * everything but the quick-add bar. Without a group of our own Android 16 bundles them itself and
 * posts each one after the first silently while one is still on screen, so today's reminder would
 * make no sound if yesterday's wasn't swiped away. The children alert, the summary never does.
 *
 * The summary is on the reminders channel, so the stack ranks above the quick-add bar. It says the
 * newest one's title and "+N" for the rest; a tap opens Updates. It goes with the last of them.
 */
// @feature:reminders.notifications
object NoticeGroup {
    private const val TAG = "EnsydoAlarms"

    /** The Capacitor app's, as the summary's tag and ID. */
    const val GROUP = "com.ensydo.app.NOTICES"
    private const val SUMMARY_TAG = "reminders"
    private const val SUMMARY_ID = 1

    fun isSummary(n: Notification) = n.flags and Notification.FLAG_GROUP_SUMMARY != 0

    /** One of the group's: on screen, or posted and about to be. */
    class Up(val tag: String?, val id: Int, val notification: Notification, val postTime: Long)

    private class Fresh(val up: Up, val since: Long)

    /**
     * Posted and not seen listed yet. `notify` returns before Android has taken the notification up
     * (longer the busier the phone is, as when its clock changes), so it isn't in `activeNotifications`
     * at once. Cancelling the summary now would take it along: Android gets to both in order, and
     * cancels a group with its summary. A reminder would be lost for good, as it counts as shown.
     */
    private val fresh = ArrayList<Fresh>()

    /** Which posting a notification is of: one posted again has the same tag and ID as the older one still listed. */
    private const val EXTRA_POST = "com.ensydo.nativeapp.post"

    private fun mark(n: Notification) = n.extras.getLong(EXTRA_POST)

    /** How long one counts as [fresh] at most: Android may never list it (its channel is off). */
    internal const val FRESH_MS = 5_000L

    /** How soon to look whether it's listed: before anyone swipes it away or taps it. */
    internal const val LOOK_MS = 1_000L
    private var looking = false

    /** Runs the work so many ms later, off the main thread. */
    internal var later: (Long, () -> Unit) -> Unit = { ms, work -> clock.schedule(work, ms, TimeUnit.MILLISECONDS) }
    private val clock by lazy { Executors.newSingleThreadScheduledExecutor { Thread(it, "ensydo-notices").apply { isDaemon = true } } }

    /** Looks again while something is [fresh]; the summary follows what's there then. */
    private fun look(c: Context) {
        if (looking || fresh.isEmpty()) return
        looking = true
        later(LOOK_MS) {
            synchronized(this) { looking = false }
            cancel(c)
        }
    }

    /** The group's notifications, those about to show included. */
    private fun shown(nm: NotificationManager): List<Up> {
        val listed = nm.activeNotifications.filter { it.notification.group == GROUP && !isSummary(it.notification) }
            .map { Up(it.tag, it.id, it.notification, it.postTime) }
        val now = SystemClock.elapsedRealtime()
        fresh.removeAll { f ->
            now - f.since >= FRESH_MS || listed.any { mark(it.notification) == mark(f.up.notification) }
        }
        return listed.filterNot { l -> fresh.any { it.up.tag == l.tag && it.up.id == l.id } } + fresh.map { it.up }
    }

    @Synchronized
    fun shown(c: Context): List<Up> = shown(c.getSystemService(NotificationManager::class.java))

    /** Shows [b] in the group; whether it could. Off the main thread. */
    @Synchronized
    fun post(c: Context, tag: String, id: Int, b: Notification.Builder): Boolean {
        val nm = c.getSystemService(NotificationManager::class.java)
        val n = b.setGroup(GROUP).setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
            .addExtras(Bundle().apply { putLong(EXTRA_POST, System.nanoTime()) }).build()
        val up = Up(tag, id, n, System.currentTimeMillis())
        return try {
            nm.notify(tag, id, n)
            fresh.removeAll { it.up.tag == tag && it.up.id == id }
            fresh += Fresh(up, SystemClock.elapsedRealtime())
            val rest = shown(nm).filterNot { it.tag == tag && it.id == id }
            look(c)
            summary(c, nm, title(n), rest.size)
            true
        } catch (e: SecurityException) {
            // No permission to post notifications.
            Log.w(TAG, "a notification couldn't show: ${e::class.simpleName}")
            false
        }
    }

    /** Takes away those of the group that [which] says; the summary follows. */
    @Synchronized
    fun cancel(c: Context, which: (Up) -> Boolean = { false }) {
        val nm = c.getSystemService(NotificationManager::class.java)
        // (A cancelled one may be listed for a moment longer.)
        val up = shown(nm)
        val gone = up.filter(which)
        val rest = up - gone.toSet()
        for (n in gone) nm.cancel(n.tag, n.id)
        fresh.removeAll { it.up in gone }
        look(c)
        val newest = rest.maxByOrNull { it.postTime } ?: return nm.cancel(SUMMARY_TAG, SUMMARY_ID)
        // None listed yet: the summary came with them, and [look] sees to it.
        if (rest.all { up -> fresh.any { it.up === up } }) return
        try {
            summary(c, nm, title(newest.notification), rest.size - 1)
        } catch (e: SecurityException) {
            Log.w(TAG, "the summary couldn't show: ${e::class.simpleName}")
        }
    }

    private fun title(n: Notification) = n.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()

    private fun summary(c: Context, nm: NotificationManager, title: String, more: Int) {
        Notices.channels(c)
        val b = Notification.Builder(c, Alarms.CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(c.getString(R.string.app_name))
            .setContentText(if (more == 0) title else "$title +$more")
            .setGroup(GROUP)
            .setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
            .setGroupSummary(true)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(Notices.openAt(c, OldIntents.VIEW, "updates", SUMMARY_TAG.hashCode()))
        Notices.lockScreen(c, b, R.string.lock_reminder)
        nm.notify(SUMMARY_TAG, SUMMARY_ID, b.build())
    }
}
