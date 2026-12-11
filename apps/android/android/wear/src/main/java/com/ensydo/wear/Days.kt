package com.ensydo.wear

import android.content.Context
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Upcoming's day headings: "Tomorrow", then "Wed 19" in the watch's language. */
object Days {
    fun label(c: Context, date: String, today: LocalDate = LocalDate.now(), locale: Locale = Locale.getDefault()): String {
        val d = try {
            LocalDate.parse(date)
        } catch (_: Exception) {
            return date
        }
        if (d == today.plusDays(1)) return c.getString(R.string.tomorrow)
        // "Wed 18" as on the phone's Upcoming; German writes the day as "Mi., 18."
        val pattern = if (locale.language == "de") "EEE, d." else "EEE d"
        return d.format(DateTimeFormatter.ofPattern(pattern, locale))
    }
}
