package com.ensydo.nativeapp.reminders

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.movein.MoveInWork
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/**
 * The reminder alarm, the reminder buttons, and the system events after which the alarm has to
 * be armed again: a restart (BOOT_COMPLETED arrives after the first unlock, so what was missed
 * shows then), an app update, a clock or time-zone change, the exact-alarm permission. None of
 * them needs the app on screen; Done, Snooze and Seen are written by the core ([ReminderActions]).
 * The work runs on a thread of its own, never the main one.
 */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        val c = context.applicationContext
        val result = goAsync()
        worker.execute {
            try {
                handle(c, intent, action)
            } finally {
                result.finish()
            }
        }
    }

    companion object {
        const val FIRE = "com.ensydo.nativeapp.REMINDER_FIRE"
        const val DONE = "com.ensydo.nativeapp.REMINDER_DONE"
        const val SNOOZE = "com.ensydo.nativeapp.REMINDER_SNOOZE"

        /** A reminder swiped away: seen, so other devices drop theirs. */
        const val SEEN = "com.ensydo.nativeapp.REMINDER_SEEN"

        /** Others' news swiped away ([ActivityNotices]): seen, so other devices drop theirs too. */
        const val ACTIVITY_SEEN = "com.ensydo.nativeapp.ACTIVITY_SEEN"

        /** What's kept on disk to be written is written now (the Today widget's ticks). */
        const val WRITE = "com.ensydo.nativeapp.ACTIONS_WRITE"

        /** Settings' test reminder, a minute after it was asked for ([Health.testLater]). */
        const val TEST = "com.ensydo.nativeapp.REMINDER_TEST"

        /** Every few hours: whether the background sync still works ([SyncNotice]). */
        const val SYNC_CHECK = "com.ensydo.nativeapp.SYNC_CHECK"

        private const val EXTRA_ID = "id"
        private const val EXTRA_IDS = "ids"
        private const val EXTRA_OCC = "occ"
        private const val EXTRA_AT = "at"
        private const val EXTRA_UNTIL = "until"
        private const val EXTRA_TOLD = "told"

        /** One at a time, in the order they came: an alarm and a tap never arm at once. */
        private val worker = Executors.newSingleThreadExecutor { Thread(it, "ensydo-alarms").apply { isDaemon = true } }

        /** What the broadcast asks; on [worker]. */
        // @feature:reminders.snooze
        fun handle(c: Context, intent: Intent, action: String) {
            val now = System.currentTimeMillis()
            val id = intent.getStringExtra(EXTRA_ID)
            when (action) {
                DONE -> if (id != null) {
                    Notices.dismiss(c, id)
                    ReminderActions.run(c, doneEvent(id, intent.getStringExtra(EXTRA_OCC).orEmpty(), now))
                }
                // The session ended ([com.ensydo.nativeapp.core.DeviceKeys]): no core can set it again until the next
                // log-in, so it stays where it is. (A Done waits for that log-in, PendingActions; so does this during the move in.)
                SNOOZE -> if (id != null && (ReminderActions.live != null || !MoveGate.settled(c) || DeviceKeys(c).session() != null)) {
                    Notices.dismiss(c, id)
                    ReminderActions.run(c, event("snooze").put("now", now).put("id", id).put("until", intent.getStringExtra(EXTRA_UNTIL) ?: "short").put("at", intent.getLongExtra(EXTRA_AT, 0L)))
                }
                SEEN -> {
                    NoticeGroup.cancel(c)
                    val ids = intent.getStringArrayExtra(EXTRA_IDS).orEmpty()
                    if (ids.isNotEmpty()) ReminderActions.run(c, TapSeen.remindersSeen(ids.toList(), intent.getLongExtra(EXTRA_AT, 0L), now))
                }
                // @feature:updates.shared-notices
                ACTIVITY_SEEN -> {
                    NoticeGroup.cancel(c)
                    intent.getStringExtra(EXTRA_TOLD)?.let { told ->
                        ReminderActions.seen(c, TapSeen.newsSeen(JSONArray(told), now))
                    }
                }
                WRITE -> {
                    Notices.arm(c)
                    ReminderActions.writeWaiting(c)
                }
                TEST -> Health.testCame(c)
                SYNC_CHECK -> SyncNotice.check(c)
                // FIRE, a restart, an update, the clock, the zone, the exact-alarm permission.
                else -> {
                    Notices.arm(c)
                    SyncNotice.ensure(c)
                    // The update from the Capacitor app: its data moves without the app being opened.
                    if (action == Intent.ACTION_MY_PACKAGE_REPLACED || action == Intent.ACTION_BOOT_COMPLETED) MoveInWork.ifNeeded(c)
                }
            }
        }

        /** The core's Done of task [id]'s occurrence [occ] (its day; empty: it has none). */
        internal fun doneEvent(id: String, occ: String, now: Long) = event("done").put("now", now).put("id", id).put("occ", occ)

        internal fun write(c: Context): Intent = Intent(WRITE).setClass(c, AlarmReceiver::class.java)

        private fun event(name: String) = JSONObject().put("feature", "reminder").put("event", name)

        private fun broadcast(c: Context, code: Int, intent: Intent): PendingIntent =
            PendingIntent.getBroadcast(c, code, intent.setClass(c, AlarmReceiver::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        /** The alarm's: one for the app, set again for each next reminder. */
        fun fire(c: Context): PendingIntent = broadcast(c, 0, Intent(FIRE))

        /** Settings' test reminder's alarm. */
        fun test(c: Context): PendingIntent = broadcast(c, 5, Intent(TEST))

        /** The background sync's check. */
        fun syncCheck(c: Context): PendingIntent = broadcast(c, SYNC_CHECK_CODE, Intent(SYNC_CHECK))

        /** [syncCheck], while its alarm is set. */
        fun syncCheckSet(c: Context): PendingIntent? =
            PendingIntent.getBroadcast(c, SYNC_CHECK_CODE, Intent(SYNC_CHECK).setClass(c, AlarmReceiver::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_NO_CREATE)

        private const val SYNC_CHECK_CODE = 6

        /** Done on reminder [a]'s notification [code]. */
        fun done(c: Context, a: Alarm, code: Int): PendingIntent =
            broadcast(c, code * 8 + 1, Intent(DONE).putExtra(EXTRA_ID, a.id).putExtra(EXTRA_OCC, a.occ))

        /** Snooze ([until]: `short`, `hour` or `morning`, the core's `reminder::Snooze`) on reminder [a]'s notification [code]. */
        fun snooze(c: Context, a: Alarm, until: String, code: Int): PendingIntent =
            broadcast(c, code * 8 + when (until) { "morning" -> 4; "hour" -> 5; else -> 2 }, Intent(SNOOZE).putExtra(EXTRA_ID, a.id).putExtra(EXTRA_UNTIL, until).putExtra(EXTRA_AT, a.at))

        /** Others' news on notification [code] swiped away: [told] is where its events are (the core's `Told`s). */
        fun activitySeen(c: Context, told: JSONArray, code: Int): PendingIntent =
            broadcast(c, code, Intent(ACTIVITY_SEEN).putExtra(EXTRA_TOLD, told.toString()))

        /** Notification [code] (of [ids], due at [at]) swiped away. */
        fun seen(c: Context, ids: List<String>, at: Long, code: Int): PendingIntent =
            broadcast(c, code * 8 + 3, Intent(SEEN).putExtra(EXTRA_IDS, ids.toTypedArray()).putExtra(EXTRA_AT, at))
    }
}
