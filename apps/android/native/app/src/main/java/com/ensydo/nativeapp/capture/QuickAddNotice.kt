package com.ensydo.nativeapp.capture

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import androidx.compose.runtime.Immutable
import com.ensydo.app.QuickAddActivity
import com.ensydo.nativeapp.MainActivity
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.lock.AppLock
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.reminders.Notices
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.widget.GlancePlace
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * How many tasks Today has to do (the core's `TodayCount` screen,
 * crates/ensydo-core/src/screens/today.rs), and until when that's today's.
 */
@Immutable
data class TodayCount(val count: Int, val until: Long?) {
    companion object {
        const val KEY = """{"screen":"todayCount"}"""

        /** The core's model; null while it's another (loading). */
        fun parse(json: JSONObject): TodayCount? {
            if (json.optString("screen") != "todayCount") return null
            return TodayCount(json.getInt("count"), if (json.isNull("nextDayAt")) null else json.getLong("nextDayAt"))
        }
    }
}

/** The app's new task card for the Inbox or [place] (a widget's), asked for from outside it ([OldIntents.NewTask]): [text] is typed in it already. */
@Immutable
data class QuickAddAsk(val text: String = "", val place: GlancePlace? = null, val nonce: Long = System.nanoTime())

/**
 * The quick-add notification (capture.quick-add-notification, the Capacitor app's QuickAdd.kt): a
 * silent notification that stays, titled Today with today's count (the core's [TodayCount]), with
 * a New task reply field, Quick add (the card over other apps, [QuickAddActivity]) and Speak (that
 * card already listening, saved when you stop talking). The typed title goes to the core's `add` ([ReminderActions.add]: the app's
 * core when it's open, else one of its own), off the main thread. On by default; Settings ›
 * Notifications turns it off.
 *
 * Swiped away (Android 14 lets an ongoing one go), it comes back at once; the third swipe asks
 * what a swipe should do: show it again, hide it for 30 minutes or turn it off (with an Undo).
 * The answer is kept until Settings switches it off and on again: from then on a swipe brings it
 * back (Show again) or hides it for 30 minutes (Hide 30 min), and it doesn't ask again. The
 * question swiped away is no answer: hidden for 30 minutes, then three swipes again before it asks.
 */
// @feature:capture.quick-add-notification
object QuickAddNotice {
    private const val TAG = "EnsydoQuickAdd"
    private const val PREFS = "ensydo-quick-add"
    private const val ON = "on"
    private const val COUNT = "count"
    private const val COUNT_UNTIL = "countUntil"
    private const val SWIPES = "swipes"
    private const val ASKING = "asking"
    private const val SNOOZED_UNTIL = "snoozedUntil"
    /** Answered Show again: a swipe brings it back, it doesn't ask again. */
    private const val KEPT = "kept"
    /** Answered Hide 30 min: a swipe hides it, it doesn't ask again. */
    private const val HIDES = "hides"

    /** The Capacitor app's too, so its update in place keeps what the person set for it. */
    const val CHANNEL = "quick-add-2"

    /** This app's own before it took the Capacitor app's ([com.ensydo.nativeapp.movein.OldJobs] ends the others). */
    private const val OLD_CHANNEL = "quick-add"
    const val ID = 7302
    /** The question, then its Undo, in the same place. */
    const val QUESTION_ID = 7303
    const val KEY_TEXT = "title"
    const val ADD = "com.ensydo.nativeapp.QUICK_ADD"
    const val DISMISSED = "com.ensydo.nativeapp.QUICK_ADD_DISMISSED"
    const val QUESTION_DISMISSED = "com.ensydo.nativeapp.QUICK_ADD_QUESTION_DISMISSED"
    const val SHOW = "com.ensydo.nativeapp.QUICK_ADD_SHOW"
    const val SNOOZE = "com.ensydo.nativeapp.QUICK_ADD_SNOOZE"
    const val TURN_OFF = "com.ensydo.nativeapp.QUICK_ADD_TURN_OFF"
    const val UNDO = "com.ensydo.nativeapp.QUICK_ADD_UNDO"
    /** The 30 minutes are over. */
    const val WAKE = "com.ensydo.nativeapp.QUICK_ADD_WAKE"

    /** Swipes that bring it straight back; the next one asks. */
    const val FREE_SWIPES = 2
    const val SNOOZE_MS = 30 * 60 * 1000L
    /** How long the Undo stays. */
    const val UNDO_MS = 15_000L

    /** Whether someone is signed in (a test's own). */
    @Volatile
    internal var signedIn: (Context) -> Boolean = { DeviceKeys(it).session() != null }

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** Whether it's on (the default). */
    fun on(c: Context): Boolean = prefs(c).getBoolean(ON, true)

    /** Settings' switch (or the question's Turn off and its Undo): kept, starting afresh (no snooze, no question, no answer), then shown or taken away. Off the main thread. */
    fun set(c: Context, on: Boolean) {
        OffMain.check("QuickAddNotice.set")
        prefs(c).edit().putBoolean(ON, on)
            .remove(SWIPES).remove(ASKING).remove(SNOOZED_UNTIL).remove(KEPT).remove(HIDES).commit()
        if (!on) cancelQuestion(c)
        refresh(c)
    }

    /** Hidden until then (ms), or 0. */
    fun snoozedUntil(c: Context, now: Long = System.currentTimeMillis()): Long =
        prefs(c).getLong(SNOOZED_UNTIL, 0).takeIf { it > now } ?: 0

    fun asking(c: Context): Boolean = prefs(c).getBoolean(ASKING, false)

    fun kept(c: Context): Boolean = prefs(c).getBoolean(KEPT, false)

    fun hides(c: Context): Boolean = prefs(c).getBoolean(HIDES, false)

    /** Today's count as the core last said it: shown again when it's new. Off the main thread. */
    fun counted(c: Context, count: TodayCount) {
        OffMain.check("QuickAddNotice.counted")
        if (count == todayCount(c)) return
        prefs(c).edit().putInt(COUNT, count.count).putLong(COUNT_UNTIL, count.until ?: Long.MAX_VALUE).commit()
        refresh(c)
    }

    /** Today's count as kept; null before the core said one, and once its day is over (the core's next day). */
    fun todayCount(c: Context, now: Long = System.currentTimeMillis()): TodayCount? {
        val p = prefs(c)
        if (!p.contains(COUNT)) return null
        val until = p.getLong(COUNT_UNTIL, 0)
        if (now >= until) return null
        return TodayCount(p.getInt(COUNT, 0), until.takeIf { it != Long.MAX_VALUE })
    }

    /** Shown when it's on, someone is signed in and it's neither hidden nor asking; else taken away. Off the main thread. */
    fun refresh(c: Context, failed: Boolean = false) {
        OffMain.check("QuickAddNotice.refresh")
        val nm = c.getSystemService(NotificationManager::class.java)
        if (!signedIn(c)) {
            // No count of an account that's gone, and no question.
            prefs(c).edit().remove(COUNT).remove(COUNT_UNTIL).commit()
            cancelQuestion(c)
            return cancel(c)
        }
        if (!on(c)) return cancel(c)
        val until = snoozedUntil(c)
        // (The alarm armed again in case a restart lost it.)
        if (until > 0 && wakeIntent(c, PendingIntent.FLAG_NO_CREATE) == null) armWake(c, until)
        if (asking(c) || until > 0) return cancel(c)
        post(c, ID, build(c, failed))
    }

    /** Taken away (signed out, off, hidden or asking). */
    fun cancel(c: Context) {
        c.getSystemService(NotificationManager::class.java).cancel(ID)
    }

    /** Swiped away: back at once the first times, then the question in its place; with an answer, as that says. */
    internal fun dismissed(c: Context) {
        if (!on(c)) return
        if (kept(c)) return refresh(c)
        if (hides(c)) return snooze(c)
        val swipes = prefs(c).getInt(SWIPES, 0) + 1
        prefs(c).edit().putInt(SWIPES, swipes).commit()
        if (swipes > FREE_SWIPES) ask(c) else refresh(c)
    }

    /** An answer to the question (or the question swiped away): three swipes again before it asks. */
    internal fun answer(c: Context, action: String) {
        prefs(c).edit().remove(ASKING).remove(SWIPES).commit()
        cancelQuestion(c)
        when (action) {
            SHOW -> prefs(c).edit().putBoolean(KEPT, true).remove(HIDES).commit()
            SNOOZE -> {
                prefs(c).edit().putBoolean(HIDES, true).remove(KEPT).commit()
                snooze(c)
            }
            QUESTION_DISMISSED -> snooze(c)
            TURN_OFF -> {
                set(c, false)
                post(c, QUESTION_ID, undoNotice(c))
            }
        }
        refresh(c)
    }

    /** Turn off's Undo: on again. */
    internal fun undo(c: Context) {
        cancelQuestion(c)
        set(c, true)
    }

    /** The 30 minutes are over: shown again. */
    internal fun wake(c: Context) = refresh(c)

    private fun ask(c: Context) {
        prefs(c).edit().putBoolean(ASKING, true).commit()
        refresh(c)
        post(c, QUESTION_ID, questionNotice(c))
    }

    /** Hidden for 30 minutes, then back by an alarm (inexact is fine). */
    private fun snooze(c: Context) {
        val until = System.currentTimeMillis() + SNOOZE_MS
        prefs(c).edit().remove(ASKING).putLong(SNOOZED_UNTIL, until).commit()
        armWake(c, until)
        refresh(c)
    }

    private fun wakeIntent(c: Context, flags: Int): PendingIntent? =
        PendingIntent.getBroadcast(c, 6, Intent(c, QuickAddReceiver::class.java).setAction(WAKE), PendingIntent.FLAG_IMMUTABLE or flags)

    private fun armWake(c: Context, at: Long) {
        val wake = wakeIntent(c, PendingIntent.FLAG_UPDATE_CURRENT) ?: return
        c.getSystemService(AlarmManager::class.java).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, wake)
    }

    private fun cancelQuestion(c: Context) {
        c.getSystemService(NotificationManager::class.java).cancel(QUESTION_ID)
    }

    private fun post(c: Context, id: Int, n: Notification) {
        try {
            c.getSystemService(NotificationManager::class.java).notify(id, n)
        } catch (e: SecurityException) {
            // No permission to post notifications.
            Log.w(TAG, "the quick-add notification couldn't show: ${e::class.simpleName}")
        }
    }

    private fun broadcast(c: Context, action: String, code: Int): PendingIntent =
        PendingIntent.getBroadcast(c, code, Intent(c, QuickAddReceiver::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    /** Quick add over whatever is on screen; [listen]: Speak, hands-free (its alias: only this app can start it). */
    fun newTaskIntent(c: Context, listen: Boolean): Intent =
        if (listen) {
            Intent(QuickAddActivity.ACTION_SPEAK).setClassName(c, QuickAddActivity.HANDS_FREE).putExtra(QuickAddActivity.EXTRA_HANDS_FREE, true)
        } else {
            Intent(c, QuickAddActivity::class.java)
        }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    private fun channel(c: Context): String {
        val nm = c.getSystemService(NotificationManager::class.java)
        // Default importance, but silent: among the others at the top, not under "Silent".
        val ch = NotificationChannel(CHANNEL, c.getString(R.string.channel_quick_add), NotificationManager.IMPORTANCE_DEFAULT)
        ch.setShowBadge(false)
        ch.setSound(null, null)
        ch.enableVibration(false)
        nm.createNotificationChannel(ch)
        dropOldChannels(c)
        return CHANNEL
    }

    /** Off the phone's settings; the Capacitor app makes its own again after an undo, set as they were. */
    fun dropOldChannels(c: Context) {
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.deleteNotificationChannel(OLD_CHANNEL)
    }

    /** What its line says: [failed] the last title couldn't be saved, else today's count while the core's is today's. */
    fun line(c: Context, failed: Boolean, count: TodayCount?): String = when {
        failed -> c.getString(R.string.quick_add_failed)
        count == null -> c.getString(R.string.quick_add_placeholder)
        count.count == 0 -> c.getString(R.string.quick_add_today_none)
        else -> c.resources.getQuantityString(R.plurals.quick_add_today_count, count.count, count.count)
    }

    /** The notification; [failed]: the last title couldn't be saved, it says so. */
    fun build(c: Context, failed: Boolean = false): Notification {
        // A reply field must be mutable: Android writes the text into the intent.
        val reply = PendingIntent.getBroadcast(
            c, 2, Intent(c, QuickAddReceiver::class.java).setAction(ADD), PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val input = RemoteInput.Builder(KEY_TEXT).setLabel(c.getString(R.string.quick_add_placeholder)).build()
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val today = Notices.openAt(c, OldIntents.VIEW, "today", 3)
        val quick = PendingIntent.getActivity(c, 1, newTaskIntent(c, listen = false), flags)
        val speak = PendingIntent.getActivity(c, 5, newTaskIntent(c, listen = true), flags)
        val title = c.getString(R.string.quick_add_title)
        val b = Notification.Builder(c, channel(c))
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(title)
            .setContentText(line(c, failed, if (AppLock.of(c).hidesTasks()) null else todayCount(c)))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setDeleteIntent(broadcast(c, DISMISSED, 4))
            .setContentIntent(today)
            .addAction(Notification.Action.Builder(null, c.getString(R.string.new_task), reply).addRemoteInput(input).build())
            .addAction(Notification.Action.Builder(null, c.getString(R.string.quick_add_open), quick).build())
            .addAction(Notification.Action.Builder(null, c.getString(R.string.quick_add_speak), speak).build())
        // Locked: the title only, without today's count.
        b.setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(Notification.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_stat_ensydo).setContentTitle(title).build())
        return b.build()
    }

    /** Settings › Notifications in the app, where it's switched on and off. */
    private fun settingsIntent(c: Context): PendingIntent = PendingIntent.getActivity(
        c, 7,
        Intent(Intent.ACTION_VIEW, Uri.parse(SETTINGS_LINK), c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /** The web's path to Settings › Notifications (the core's link reads it). */
    private const val SETTINGS_LINK = "https://app.ensydo.com/settings/notifications"

    /** The question after the third swipe: a tap opens Settings; it stays until it's answered or swiped away. */
    fun questionNotice(c: Context): Notification {
        val body = c.getString(R.string.quick_add_ask_body)
        return Notification.Builder(c, channel(c))
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(c.getString(R.string.quick_add_ask_title, c.getString(R.string.quick_add_title)))
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setContentIntent(settingsIntent(c))
            .setDeleteIntent(broadcast(c, QUESTION_DISMISSED, 8))
            .addAction(Notification.Action.Builder(null, c.getString(R.string.quick_add_show), broadcast(c, SHOW, 9)).build())
            .addAction(Notification.Action.Builder(null, c.getString(R.string.quick_add_snooze), broadcast(c, SNOOZE, 10)).build())
            .addAction(Notification.Action.Builder(null, c.getString(R.string.quick_add_turn_off), broadcast(c, TURN_OFF, 11)).build())
            .build()
    }

    /** After Turn off, in the question's place for a while: a slip of the finger is undone. */
    fun undoNotice(c: Context): Notification = Notification.Builder(c, channel(c))
        .setSmallIcon(R.drawable.ic_stat_ensydo)
        .setContentTitle(c.getString(R.string.quick_add_off_title, c.getString(R.string.quick_add_title)))
        .setContentText(c.getString(R.string.quick_add_off_body))
        .setOnlyAlertOnce(true)
        .setShowWhen(false)
        .setContentIntent(settingsIntent(c))
        .setAutoCancel(true)
        .setTimeoutAfter(UNDO_MS)
        .addAction(Notification.Action.Builder(null, c.getString(R.string.quick_add_undo), broadcast(c, UNDO, 12)).build())
        .build()
}

/**
 * The quick-add notification's reply ([QuickAddNotice.ADD]), its swipe, the question's answers,
 * the end of a hide, and what shows it again after a restart or an update. The work runs on a
 * thread of its own.
 */
class QuickAddReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val c = context.applicationContext
        val action = intent.action
        val text = if (action == QuickAddNotice.ADD) {
            RemoteInput.getResultsFromIntent(intent)?.getCharSequence(QuickAddNotice.KEY_TEXT)?.toString()?.trim()
        } else {
            null
        }
        val result = goAsync()
        worker.execute {
            try {
                handle(c, action, text)
            } finally {
                result.finish()
            }
        }
    }

    companion object {
        private val worker = Executors.newSingleThreadExecutor { Thread(it, "ensydo-quick-add").apply { isDaemon = true } }

        /** What [action] does; off the main thread. */
        internal fun handle(c: Context, action: String?, text: String?) {
            when (action) {
                QuickAddNotice.DISMISSED -> QuickAddNotice.dismissed(c)
                QuickAddNotice.SHOW, QuickAddNotice.SNOOZE, QuickAddNotice.TURN_OFF, QuickAddNotice.QUESTION_DISMISSED ->
                    QuickAddNotice.answer(c, action)
                QuickAddNotice.UNDO -> QuickAddNotice.undo(c)
                QuickAddNotice.WAKE -> QuickAddNotice.wake(c)
                QuickAddNotice.ADD -> {
                    // Failed only when it wasn't written (YAFjltcK): one whose end didn't come may be.
                    val added = text.isNullOrEmpty() || runCatching { ReminderActions.add(c, text) }.getOrDefault(false) != false
                    // Posted again, which also ends the reply field's spinner.
                    QuickAddNotice.refresh(c, failed = !added)
                }
                // A restart or an update.
                else -> QuickAddNotice.refresh(c)
            }
        }
    }
}
