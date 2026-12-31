package com.ensydo.nativeapp.reminders

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.OffMain

/**
 * An invitation to a shared list or a group, or a request to share one, waits for an answer and the
 * app isn't in view (the web's `showInvitation`, AbsnXt3G): one notification for all of them, which
 * says only that there is one. Who it's from and what it's to, the app shows once it's open: a
 * stranger may invite, and gets no words of their own onto this phone's screen.
 *
 * Which wait is the core's invitations screen, read after each sync, in the background too. Each is
 * told once: the lists and groups told are kept (IDs only), and a day longer than they wait, so one
 * taken back and sent again isn't told again. At most [A_DAY] a day, whoever sends them: more are
 * only in the app.
 */
// @feature:share.invitation-notices
object InvitationNotices {
    const val CHANNEL = "invitations"
    const val TAG = "invitation"
    const val ID = 1

    private const val PREFS = "ensydo-invitations"
    private const val KEPT_MS = 24 * 3_600_000L

    /** How often a day this phone tells of invitations (each time kept beside the IDs, as [SHOWN] and when). */
    private const val A_DAY = 5
    private const val SHOWN = "shown:"

    /**
     * [waiting]: the lists and groups whose invitation or request waits now. One not told yet shows
     * the notification, but not while the app is [inView] (its banner tells it) nor with
     * notifications off here. None left: it goes. Off the main thread.
     */
    @Synchronized
    fun tell(c: Context, waiting: Set<String>, inView: Boolean, now: Long = System.currentTimeMillis()) {
        OffMain.check("InvitationNotices.tell")
        val prefs = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val told = prefs.all.mapValues { it.value as? Long ?: 0L }
        val fresh = waiting.any { it !in told }
        val edit = prefs.edit()
        for ((id, at) in told) if (id !in waiting && now - at >= KEPT_MS) edit.remove(id)
        for (id in waiting) edit.putLong(id, now)
        val show = fresh && !inView && !NotifyAsk.off(c) && told.count { (id, at) -> id.startsWith(SHOWN) && now - at < KEPT_MS } < A_DAY
        if (show) edit.putLong(SHOWN + now, now)
        // Kept first: a notice that can't show isn't tried again at every sync.
        edit.commit()
        if (waiting.isEmpty() || inView) seen(c) else if (show) show(c)
    }

    /** The app came into view, or nothing waits any more: the notification goes. */
    fun seen(c: Context) {
        NoticeGroup.cancel(c) { it.tag == TAG }
    }

    /** Signed out: nothing on screen, nothing kept. */
    @Synchronized
    fun clear(c: Context) {
        seen(c)
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit()
    }

    private fun show(c: Context) {
        c.getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(CHANNEL, c.getString(R.string.channel_invitations), NotificationManager.IMPORTANCE_DEFAULT))
        val b = Notification.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(c.getString(R.string.notif_invitation))
            .setContentText(c.getString(R.string.notif_invitation_open))
            .setShowWhen(true)
            .setAutoCancel(true)
            // Another one while it's still there makes no sound.
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_SOCIAL)
            .setContentIntent(Notices.open(c, TAG.hashCode()))
        Notices.lockScreen(c, b, R.string.notif_invitation)
        NoticeGroup.post(c, TAG, ID, b)
    }
}
