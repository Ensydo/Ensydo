package com.ensydo.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import kotlin.concurrent.thread

/**
 * New tasks from outside the app: they go into the queue (Store) and the background runner saves
 * them with the app's quick-add parser, so "dentist friday 3pm" works as in the app. Also the
 * ongoing notification (on by default, Settings → Notifications): a tap opens Today, its actions
 * are a "New task" reply field, "Quick add" (the dialog) and "Speak" (the dialog, already
 * listening, saved when you stop talking).
 *
 * Swiped away (Android 14 lets people dismiss ongoing notifications) it comes back at once, so
 * it stays at hand; the third swipe asks what a swipe should do: show it again, hide it for 30
 * minutes or turn it off (with an Undo), and where that's set in the app. The answer is kept,
 * through restarts, until Settings switches it off and on again (which starts afresh): from then on
 * a swipe brings it back (Show again) or hides it for 30 minutes (Hide 30 min), and it doesn't ask
 * again; Turn off is the setting itself. The question swiped away (or cleared) is no answer: hidden
 * for 30 minutes, then three swipes again before it asks. (Whatever the answer, it must not ask
 * again three swipes after each hide, nor at the very next swipe after the question was swiped
 * away, N4MX2i8V.)
 */
class QuickAdd : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        when (intent.action) {
            DISMISSED -> return dismissed(app)
            QUESTION_DISMISSED -> return answer(app) { snooze(app) }
            SHOW -> return answer(app) { Store.prefs(app).edit().putBoolean(KEPT, true).remove(HIDES).apply() }
            SNOOZE -> return answer(app) { hideOnSwipe(app) }
            TURN_OFF -> return answer(app) { turnOff(app) }
            UNDO -> {
                cancelQuestion(app)
                return setNotification(app, true)
            }
            WAKE -> return refreshNotification(app)
        }
        if (intent.action != ADD) return
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(KEY_TEXT)?.toString()?.trim()
        val c = context.applicationContext
        val result = goAsync()
        thread {
            try {
                if (!text.isNullOrEmpty()) add(c, text, "", "")
                // Posted again, which also ends the reply field's spinner.
                refreshNotification(c)
            } finally {
                result.finish()
            }
        }
    }

    companion object {
        const val ADD = "com.ensydo.app.QUICK_ADD"
        const val DISMISSED = "com.ensydo.app.QUICK_ADD_DISMISSED"
        const val QUESTION_DISMISSED = "com.ensydo.app.QUICK_ADD_QUESTION_DISMISSED"
        const val SHOW = "com.ensydo.app.QUICK_ADD_SHOW"
        const val SNOOZE = "com.ensydo.app.QUICK_ADD_SNOOZE"
        const val TURN_OFF = "com.ensydo.app.QUICK_ADD_TURN_OFF"
        const val UNDO = "com.ensydo.app.QUICK_ADD_UNDO"
        /** The snooze is over. */
        const val WAKE = "com.ensydo.app.QUICK_ADD_WAKE"
        /** Swipes that bring it straight back; the next one asks. */
        const val FREE_SWIPES = 2
        const val SNOOZE_MS = 30 * 60 * 1000L
        /** How long the Undo stays. */
        const val UNDO_MS = 15_000L
        private const val KEY_TEXT = "title"
        /**
         * Default importance, but silent: among the other notifications at the top, not under
         * "Silent" at the bottom. (A channel's importance can't be raised: a new ID, the old one
         * deleted.)
         */
        private const val CHANNEL = "quick-add-2"
        private const val OLD_CHANNEL = "quick-add"
        private const val NOTIFICATION_ID = 7302
        /** The question, then its Undo, in the same place. */
        const val QUESTION_ID = 7303
        private const val SWIPES = "quickAddSwipes"
        private const val ASKING = "quickAddAsking"
        private const val SNOOZED_UNTIL = "quickAddSnoozedUntil"
        /** Answered "Show again": a swipe brings it back, doesn't ask again. */
        private const val KEPT = "quickAddKept"
        /** Answered "Hide 30 min": a swipe hides it, doesn't ask again. */
        private const val HIDES = "quickAddHides"

        /** Queues a new task. `body` and `link` may be empty; with a link the title links to it. */
        fun add(c: Context, title: String, body: String, link: String) {
            val e = Store.entry("add", null)
            e.put("title", title)
            if (body.isNotEmpty()) e.put("body", body)
            if (link.isNotEmpty()) e.put("link", link)
            Store.enqueue(c, e)
        }

        fun notificationOn(c: Context): Boolean = Store.prefs(c).getBoolean("quickAddNotification", true)

        /**
         * On or off in Settings (or from the question): starts afresh, no snooze, no question, no
         * answer (the question says it's changed there).
         */
        fun setNotification(c: Context, on: Boolean) {
            Store.prefs(c).edit().putBoolean("quickAddNotification", on)
                .remove(SWIPES).remove(ASKING).remove(SNOOZED_UNTIL).remove(KEPT).remove(HIDES).apply()
            if (!on) cancelQuestion(c)
            refreshNotification(c)
        }

        /** Snoozed until then (ms), or 0. */
        fun snoozedUntil(c: Context): Long =
            Store.prefs(c).getLong(SNOOZED_UNTIL, 0).takeIf { it > System.currentTimeMillis() } ?: 0

        private fun asking(c: Context): Boolean = Store.prefs(c).getBoolean(ASKING, false)

        /** Answered "Show again" once: a swipe only brings it back. */
        fun kept(c: Context): Boolean = Store.prefs(c).getBoolean(KEPT, false)

        /** Answered "Hide 30 min" once: a swipe hides it for 30 minutes. */
        fun hides(c: Context): Boolean = Store.prefs(c).getBoolean(HIDES, false)

        /** Swiped away: back at once the first times, then the question in its place, once. */
        private fun dismissed(c: Context) {
            if (!notificationOn(c)) return
            if (kept(c)) return refreshNotification(c)
            if (hides(c)) return snooze(c)
            val prefs = Store.prefs(c)
            val swipes = prefs.getInt(SWIPES, 0) + 1
            prefs.edit().putInt(SWIPES, swipes).apply()
            if (swipes > FREE_SWIPES) ask(c) else refreshNotification(c)
        }

        /** An answer to the question (or the question swiped away): three swipes again before it asks. */
        private fun answer(c: Context, then: () -> Unit) {
            Store.prefs(c).edit().remove(ASKING).remove(SWIPES).apply()
            cancelQuestion(c)
            then()
            refreshNotification(c)
        }

        /** From now on a swipe hides it for 30 minutes; hidden now. */
        private fun hideOnSwipe(c: Context) {
            Store.prefs(c).edit().putBoolean(HIDES, true).remove(KEPT).apply()
            snooze(c)
        }

        /** Hidden for 30 minutes, then back by an alarm (inexact is fine). */
        private fun snooze(c: Context) {
            val until = System.currentTimeMillis() + SNOOZE_MS
            Store.prefs(c).edit().remove(ASKING).putLong(SNOOZED_UNTIL, until).apply()
            armWake(c, until)
            refreshNotification(c)
        }

        private fun turnOff(c: Context) {
            setNotification(c, false)
            notifyQuestion(c, undoNotice(c))
        }

        private fun wakeIntent(c: Context, flags: Int): PendingIntent? =
            PendingIntent.getBroadcast(c, 6, Intent(c, QuickAdd::class.java).setAction(WAKE), PendingIntent.FLAG_IMMUTABLE or flags)

        private fun armWake(c: Context, at: Long) {
            c.getSystemService(AlarmManager::class.java)
                .setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, wakeIntent(c, PendingIntent.FLAG_UPDATE_CURRENT)!!)
        }

        private fun cancelQuestion(c: Context) {
            c.getSystemService(NotificationManager::class.java).cancel(QUESTION_ID)
        }

        private fun ask(c: Context) {
            Store.prefs(c).edit().putBoolean(ASKING, true).apply()
            refreshNotification(c)
            notifyQuestion(c, questionNotice(c))
        }

        private fun broadcast(c: Context, action: String, code: Int): PendingIntent =
            PendingIntent.getBroadcast(c, code, Intent(c, QuickAdd::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        private fun builder(c: Context): Notification.Builder {
            val nm = c.getSystemService(NotificationManager::class.java)
            return if (Build.VERSION.SDK_INT >= 26) {
                nm.deleteNotificationChannel(OLD_CHANNEL)
                val ch = NotificationChannel(CHANNEL, Lang.of(c).getString(R.string.channel_quick_add), NotificationManager.IMPORTANCE_DEFAULT)
                ch.setShowBadge(false)
                ch.setSound(null, null)
                ch.enableVibration(false)
                nm.createNotificationChannel(ch)
                Notification.Builder(c, CHANNEL)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(c).setPriority(Notification.PRIORITY_LOW)
            }
        }

        /** Settings → Notifications in the app, where it's switched on and off. */
        private fun settingsIntent(c: Context): PendingIntent =
            PendingIntent.getActivity(c, 7, MainActivity.settingsIntent(c, "notifications"), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        private fun questionNotice(c: Context): Notification {
            val l = Lang.of(c)
            return builder(c)
                .setSmallIcon(R.drawable.ic_stat_ensydo)
                .setContentTitle(l.getString(R.string.quick_add_ask_title, l.getString(R.string.quick_add_title, l.getString(R.string.app_name))))
                .setContentText(l.getString(R.string.quick_add_ask_body))
                .setStyle(Notification.BigTextStyle().bigText(l.getString(R.string.quick_add_ask_body)))
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setWhen(System.currentTimeMillis())
                // A tap opens Settings; the question stays until it's answered or swiped away.
                .setContentIntent(settingsIntent(c))
                .setDeleteIntent(broadcast(c, QUESTION_DISMISSED, 8))
                .addAction(Notification.Action.Builder(null, l.getString(R.string.quick_add_show), broadcast(c, SHOW, 9)).build())
                .addAction(Notification.Action.Builder(null, l.getString(R.string.quick_add_snooze), broadcast(c, SNOOZE, 10)).build())
                .addAction(Notification.Action.Builder(null, l.getString(R.string.quick_add_turn_off), broadcast(c, TURN_OFF, 11)).build())
                .build()
        }

        /** After Turn off, in the question's place for a while: a slip of the finger is undone. */
        private fun undoNotice(c: Context): Notification {
            val l = Lang.of(c)
            val b = builder(c)
                .setSmallIcon(R.drawable.ic_stat_ensydo)
                .setContentTitle(l.getString(R.string.quick_add_off_title, l.getString(R.string.quick_add_title, l.getString(R.string.app_name))))
                .setContentText(l.getString(R.string.quick_add_off_body))
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setContentIntent(settingsIntent(c))
                .setAutoCancel(true)
                .addAction(Notification.Action.Builder(null, l.getString(R.string.undo), broadcast(c, UNDO, 12)).build())
            if (Build.VERSION.SDK_INT >= 26) b.setTimeoutAfter(UNDO_MS)
            return b.build()
        }

        private fun notifyQuestion(c: Context, n: Notification) {
            try {
                c.getSystemService(NotificationManager::class.java).notify(QUESTION_ID, n)
            } catch (_: SecurityException) {
                // no permission to post notifications
            }
        }

        /**
         * Posts it again after another of our notifications went up, so it's the newest of its
         * importance and stays on top of them (Android ranks by importance, then newest `when`
         * first). Nothing when it's off. Same content and `setOnlyAlertOnce`: it doesn't alert.
         * Reminders (a HIGH channel) still sit above it.
         */
        fun bump(c: Context) {
            if (notificationOn(c)) refreshNotification(c)
        }

        /** Shows the notification (with today's count) when it's on (the default) and someone is logged in. */
        fun refreshNotification(c: Context) {
            val nm = c.getSystemService(NotificationManager::class.java)
            if (!Store.snapshot(c).has("lists")) cancelQuestion(c)
            if (!notificationOn(c) || !Store.snapshot(c).has("lists")) {
                nm.cancel(NOTIFICATION_ID)
                return
            }
            // While the question is up, or snoozed (the alarm armed again in case a reboot lost it).
            val until = snoozedUntil(c)
            if (until > 0 && wakeIntent(c, PendingIntent.FLAG_NO_CREATE) == null) armWake(c, until)
            if (asking(c) || until > 0) {
                nm.cancel(NOTIFICATION_ID)
                return
            }
            val l = Lang.of(c)
            val b = builder(c)
            val count = TodayWidget.rows(c).size
            val dialog = Intent(c, QuickAddActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            val quick = PendingIntent.getActivity(c, 1, dialog, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val listening = Intent(dialog).setClassName(c, QuickAddActivity.HANDS_FREE)
                .setAction(QuickAddActivity.ACTION_SPEAK).putExtra(QuickAddActivity.EXTRA_HANDS_FREE, true)
            val speak = PendingIntent.getActivity(c, 5, listening, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            // A reply field must be mutable: Android writes the text into the intent.
            val add = Intent(c, QuickAdd::class.java).setAction(ADD)
            val reply = PendingIntent.getBroadcast(c, 2, add, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val input = RemoteInput.Builder(KEY_TEXT).setLabel(l.getString(R.string.new_task_hint)).build()
            val action = Notification.Action.Builder(null, l.getString(R.string.new_task), reply).addRemoteInput(input).build()
            val dismissed = Intent(c, QuickAdd::class.java).setAction(DISMISSED)
            val delete = PendingIntent.getBroadcast(c, 4, dismissed, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val today = PendingIntent.getActivity(c, 3, MainActivity.viewIntent(c, "today"), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            b.setSmallIcon(R.drawable.ic_stat_ensydo)
                .setContentTitle(l.getString(R.string.quick_add_title, l.getString(R.string.app_name)))
                .setContentText(if (count == 0) l.getString(R.string.today_none) else l.resources.getQuantityString(R.plurals.today_count, count, count))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setDeleteIntent(delete)
                .setShowWhen(false)
                // Explicit: newer Android keeps an update's old ranking time when `when` isn't set.
                .setWhen(System.currentTimeMillis())
                .setContentIntent(today)
                .addAction(action)
                .addAction(Notification.Action.Builder(null, l.getString(R.string.quick_add), quick).build())
                .addAction(Notification.Action.Builder(null, l.getString(R.string.action_speak), speak).build())
            // Locked: the title only, without today's count and the reply field.
            LockScreen.private(c, b, l.getString(R.string.quick_add_title, l.getString(R.string.app_name)))
            try {
                nm.notify(NOTIFICATION_ID, b.build())
            } catch (_: SecurityException) {
                // no permission to post notifications
            }
        }
    }
}
