package com.ensydo.nativeapp.ui

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.settings.LocalSynced
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

/**
 * How a row words its dates (`apps/web/src/lib/dates.ts` `dayLabel`, `dueLabel`, `deadlineLabel`):
 * the core picks which word ([DateFact.word], the countdown); this has the words, the locale's
 * date formats (as the web's: Settings' date format is for dates in numbers only, which rows don't
 * show) and the clock Settings › General picked ([hours24]). One per screen: [LocalRowWords].
 */
@Immutable
class RowWords(
    private val today: String,
    private val tomorrow: String,
    private val yesterday: String,
    private val daysLeft: (Int) -> String,
    private val locale: Locale,
    private val hours24: Boolean,
) {
    // Made once, on first use: one RowWords serves every row (LocalRowWords).
    private val thisYear by lazy { formatter("dMMM") }
    private val withYear by lazy { formatter("dMMMyyyy") }

    private fun formatter(skeleton: String): DateTimeFormatter =
        DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, skeleton), locale)

    /** The day as the core's `word` says (`dayLabel`): "Today"…, the weekday, "26 Dec" or "3 Jan 2027" in the locale's order. */
    fun day(d: DateFact): String = when (d.word) {
        "today" -> today
        "tomorrow" -> tomorrow
        "yesterday" -> yesterday
        else -> date(d)?.let {
            when (d.word) {
                "weekday" -> it.dayOfWeek.getDisplayName(TextStyle.FULL, locale)
                "dateWithYear" -> it.format(withYear)
                else -> it.format(thisYear)
            }
        } ?: d.date
    }

    /** The day, and ", 09:00" when it has a time. */
    fun due(d: DateFact): String = if (d.time == null) day(d) else "${day(d)}, ${time(d.time)}"

    /**
     * [due] inside a sentence ("Verschoben auf morgen", the web's `dayInText`): German writes heute,
     * morgen and gestern small there; English keeps "Moved to Today".
     */
    fun dueInText(d: DateFact): String =
        if (locale.language == "de" && d.word in setOf("today", "tomorrow", "yesterday")) due(d).replaceFirstChar { it.lowercase(locale) } else due(d)

    /**
     * A start with its length (`dueLabel`): to its last day ("10 Nov – 12 Nov") or to when it ends
     * ("Today, 16:30–17:30"), as the core works them out; else [due].
     */
    fun span(d: DateFact, ends: String?, lastDay: DateFact?): String = when {
        lastDay != null -> "${day(d)} – ${day(lastDay)}"
        d.time != null && ends != null -> "${day(d)}, ${time(d.time)}–${time(ends)}"
        else -> due(d)
    }

    /** A deadline: "3 days left" when the core counts it down ([left]), and the time; else like a date. */
    fun deadline(d: DateFact, left: Int?): String = when {
        left == null -> due(d)
        d.time == null -> daysLeft(left)
        else -> "${daysLeft(left)}, ${time(d.time)}"
    }

    /** "HH:MM" as shown: "09:05" on a 24-hour clock, else "9:05 AM". */
    fun time(hhmm: String): String {
        val (h, m) = hhmm.split(':').let { (it.getOrNull(0)?.toIntOrNull() ?: 0) to (it.getOrNull(1)?.toIntOrNull() ?: 0) }
        if (hours24) return "%02d:%02d".format(Locale.ROOT, h, m)
        val h12 = if (h % 12 == 0) 12 else h % 12
        return "%d:%02d %s".format(Locale.ROOT, h12, m, if (h < 12) "AM" else "PM")
    }

    private fun date(d: DateFact): LocalDate? = runCatching { LocalDate.parse(d.date) }.getOrNull()

    companion object {
        /** The words outside a composition (a notification, the watch), in the phone's locale and on the clock Settings › General picked; no deadline counts down there. */
        fun of(c: Context, timeFormat: String): RowWords = of(c, clock24(timeFormat, android.text.format.DateFormat.is24HourFormat(c)))

        /** The same on a clock already picked. */
        fun of(c: Context, hours24: Boolean): RowWords {
            val r = c.resources
            return RowWords(
                r.getString(R.string.day_today),
                r.getString(R.string.day_tomorrow),
                r.getString(R.string.day_yesterday),
                { "" },
                r.configuration.locales[0] ?: Locale.getDefault(),
                hours24,
            )
        }
    }
}

/** On a 24-hour clock: the time format Settings › General picked (synced), or (`auto`) the phone's. */
internal fun clock24(timeFormat: String, phone: Boolean): Boolean = when (timeFormat) {
    "24" -> true
    "12" -> false
    else -> phone
}

/** Whether times show on a 24-hour clock here: [clock24] with the synced setting and the phone's. */
@Composable
fun is24Hour(): Boolean {
    val context = LocalContext.current
    val config = LocalConfiguration.current
    val phone = remember(context, config) { android.text.format.DateFormat.is24HourFormat(context) }
    return clock24(LocalSynced.current.timeFormat, phone)
}

/** The row words, provided once for the app's tree by [ProvideRowWords] (in [EnsydoTheme]). */
val LocalRowWords = staticCompositionLocalOf<RowWords?> { null }

/** Provides [LocalRowWords] to [content]: read once per configuration and clock. */
@Composable
fun ProvideRowWords(content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalRowWords provides rowWords(), content = content)
}

/** The provided row words, or (a preview or test without [ProvideRowWords]) its own. */
@Composable
fun currentRowWords(): RowWords = LocalRowWords.current ?: rowWords()

@Composable
private fun rowWords(): RowWords {
    val config = LocalConfiguration.current
    val context = LocalContext.current
    val hours24 = is24Hour()
    return remember(config, hours24) {
        val res = context.resources
        val left = (1..7).map { res.getQuantityString(R.plurals.deadline_days_left, it, it) }
        RowWords(
            res.getString(R.string.day_today),
            res.getString(R.string.day_tomorrow),
            res.getString(R.string.day_yesterday),
            { left.getOrElse(it - 1) { "" } },
            config.locales[0] ?: Locale.getDefault(),
            hours24,
        )
    }
}
