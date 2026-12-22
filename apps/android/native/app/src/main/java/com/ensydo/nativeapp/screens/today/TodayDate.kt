package com.ensydo.nativeapp.screens.today

import android.text.format.DateFormat
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import java.time.LocalDate
import java.time.format.DateTimeFormatter

/**
 * Today's date under its title (the web's PageHeader `today-date`): the core's `today`, as
 * "Tuesday, 22 December" in the app's language and the locale's order.
 */
@Composable
internal fun longDate(today: String?): String? {
    val locale = LocalConfiguration.current.locales[0]
    val format = remember(locale) { DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "EEEEdMMMM"), locale) }
    return remember(today, format) { today?.let { runCatching { LocalDate.parse(it).format(format) }.getOrNull() } }
}
