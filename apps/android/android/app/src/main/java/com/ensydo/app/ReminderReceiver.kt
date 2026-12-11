package com.ensydo.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kotlin.concurrent.thread

/**
 * The reminder alarm, the reminder buttons, and the system events after which the alarm has to
 * be armed again (restart, app update, clock or time-zone change, exact-alarm permission). None
 * of them needs the WebView. BOOT_COMPLETED arrives after the first unlock, so nothing fires
 * before it: what was missed shows then.
 */
class ReminderReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        val c = context.applicationContext
        val result = goAsync()
        thread {
            try {
                handle(c, intent, action)
            } finally {
                result.finish()
            }
        }
    }

    companion object {
        const val FIRE = "com.ensydo.app.REMINDER_FIRE"
        const val DONE = "com.ensydo.app.REMINDER_DONE"
        const val SNOOZE = "com.ensydo.app.REMINDER_SNOOZE"

        /** A reminder swiped away: seen, so other devices drop theirs (queued for the web code) */
        const val SEEN = "com.ensydo.app.REMINDER_SEEN"

        /** An activity notice swiped away: seen (ActivityNotice) */
        const val ACTIVITY_SEEN = "com.ensydo.app.ACTIVITY_SEEN"

        fun handle(c: Context, intent: Intent, action: String) {
            val item = intent.getStringExtra(Reminders.EXTRA_ITEM)
            when (action) {
                DONE -> if (item != null) Reminders.done(c, item, intent.getStringExtra(Reminders.EXTRA_OCC))
                SNOOZE -> if (item != null) {
                    Reminders.snooze(c, item, intent.getStringExtra(Reminders.EXTRA_OCC), intent.getStringExtra("title"), intent.getStringExtra("body"), intent.getStringExtra(Reminders.EXTRA_SNOOZE), intent.getLongExtra(Reminders.EXTRA_AT, 0L))
                }
                SEEN -> if (item != null || intent.hasExtra(Reminders.EXTRA_ITEMS)) {
                    // One reminder, or each routine of a joint notice
                    val items = item?.let { arrayOf(it) } ?: intent.getStringArrayExtra(Reminders.EXTRA_ITEMS).orEmpty()
                    for (id in items) Store.enqueue(c, Store.entry("reminderSeen", id).put("fireAt", intent.getLongExtra(Reminders.EXTRA_AT, 0L)))
                    // Swiped away: the stack's count follows (its summary goes with the last).
                    NoticeGroup.update(c)
                }
                ACTIVITY_SEEN -> intent.getStringExtra(ActivityNotice.EXTRA_SEEN)?.let {
                    NoticeGroup.update(c)
                    try {
                        Store.enqueue(c, Store.entry("activitySeen", null).put("marks", org.json.JSONArray(it)))
                    } catch (_: org.json.JSONException) {
                        // nothing to note
                    }
                }
                Watchdog.CHECK -> Watchdog.check(c)
                Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> {
                    BackgroundWork.schedule(c)
                    Store.refresh(c)
                }
                else -> {
                    // FIRE, TIME_SET, TIMEZONE_CHANGED, exact-alarm permission changed
                    Reminders.arm(c)
                    if (action == Intent.ACTION_TIMEZONE_CHANGED) TodayWidget.update(c)
                }
            }
        }
    }
}
