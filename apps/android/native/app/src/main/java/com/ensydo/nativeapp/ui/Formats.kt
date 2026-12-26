package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalConfiguration
import com.ensydo.nativeapp.screens.settings.LocalSynced
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale

/*
 * Dates in numbers, as Settings › General says (synced `dateFormat`; `format.svelte.ts` `formatDate`,
 * `formatDateTime`). Rows say their dates in words instead: [RowWords].
 */

/** [d] in numbers: `dmy` "15.10.2026", `mdy` "10/15/2026", `ymd` "2026-10-15", else (`auto`) as the [locale] writes it. */
internal fun numericDate(d: LocalDate, order: String, locale: Locale): String {
    val (y, m, day) = Triple(d.year, d.monthValue, d.dayOfMonth)
    return when (order) {
        "dmy" -> "%02d.%02d.%d".format(Locale.ROOT, day, m, y)
        "mdy" -> "%02d/%02d/%d".format(Locale.ROOT, m, day, y)
        "ymd" -> "%d-%02d-%02d".format(Locale.ROOT, y, m, day)
        else -> d.format(dateFormat(locale, "dMyyyy"))
    }
}

/** A moment, its full date and time: "15.10.2026, 09:05"; [day] is `YYYY-MM-DD`, [time] `HH:MM`. */
// @feature:settings.formats
@Composable
internal fun momentText(day: String, time: String): String {
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val date = runCatching { LocalDate.parse(day) }.getOrNull()?.let { numericDate(it, LocalSynced.current.dateFormat, locale) } ?: day
    return "$date, ${currentRowWords().time(time)}"
}

/** The same of [at] (ms), in the phone's zone. */
@Composable
internal fun momentText(at: Long): String {
    val t = Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault())
    return momentText(t.toLocalDate().toString(), "%02d:%02d".format(Locale.ROOT, t.hour, t.minute))
}
