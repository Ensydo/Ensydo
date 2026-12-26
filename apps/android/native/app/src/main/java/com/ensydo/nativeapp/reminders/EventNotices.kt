package com.ensydo.nativeapp.reminders

import android.app.Notification
import android.content.Context
import android.content.res.Resources
import android.text.format.DateFormat
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.ui.RowWords
import com.ensydo.shared.Alarms
import java.util.Locale

/**
 * A calendar event's reminder on the phone (Rv6Ratd8, the web's `native/snapshot.ts`): its title,
 * the line `eventLine` words (when it starts, seen from the reminder's day, and where), the
 * calendar's name as the header. No Done or Snooze, and nothing to mark seen: a tap opens the app.
 * When it fires is the core's (`alarms::EventAlarm`); this only words it.
 */
// @feature:calendars.notifications
object EventNotices {
    fun show(c: Context, a: Alarm, e: EventNote) {
        // One per event, as the web's (tagged by the event, `reminder-notification.ts`) and the
        // Capacitor app's: an event's later alarm replaces its earlier one.
        val id = Notices.notificationId(a.id)
        val b = Notification.Builder(c, Alarms.CHANNEL)
            .setSmallIcon(R.drawable.ic_launcher_monochrome_ensydo)
            .setContentTitle(a.title.ifEmpty { c.getString(R.string.notif_untitled) })
            .setContentText(line(c.resources, e, words(c)))
            .setWhen(a.at)
            .setShowWhen(true)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_EVENT)
            .setContentIntent(Notices.openAt(c, OldIntents.VIEW, "calendar", id))
        e.calendar.takeIf { it.isNotEmpty() }?.let(b::setSubText)
        Notices.lockScreen(c, b, R.string.lock_reminder)
        Notices.notify(c, Notices.TAG_ONE, id, b.build())
    }

    /**
     * `eventLine`: "All day today", "At 14:00", "Tomorrow at 00:30", then " · " and where. The
     * core says which day ([EventNote.start]); this has the words.
     */
    fun line(r: Resources, e: EventNote, words: RowWords): String {
        val d = e.start
        val time = d.time
        val line = when {
            e.allDay || time == null -> r.getString(R.string.notif_event_all_day, dayWord(r, e, words))
            d.days == 0 -> r.getString(R.string.notif_at, words.time(time))
            else -> r.getString(R.string.notif_at_day, words.day(d), words.time(time))
        }
        val place = e.location?.trim().orEmpty()
        return if (place.isEmpty()) line else "$line · $place"
    }

    /** `dayWord`: "today", "tomorrow", "yesterday" in the line's own words, else the day's label. */
    private fun dayWord(r: Resources, e: EventNote, words: RowWords): String = when (e.start.word) {
        "today" -> r.getString(R.string.notif_day_today)
        "tomorrow" -> r.getString(R.string.notif_day_tomorrow)
        "yesterday" -> r.getString(R.string.notif_day_yesterday)
        else -> words.day(e.start)
    }

    /** The day and time words, as the rows have them, in the phone's locale and clock. */
    private fun words(c: Context): RowWords {
        val r = c.resources
        return RowWords(
            r.getString(R.string.day_today),
            r.getString(R.string.day_tomorrow),
            r.getString(R.string.day_yesterday),
            { "" },
            r.configuration.locales[0] ?: Locale.getDefault(),
            DateFormat.is24HourFormat(c),
        )
    }
}
