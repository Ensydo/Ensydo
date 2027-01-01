package com.ensydo.nativeapp.screens.calendar

import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The days' title is the same whatever it spans, never with a year (Y0Zkh4OQ). */
@RunWith(RobolectricTestRunner::class)
class DaysSpanTest {
    /** ICU writes thin and no-break spaces; which ones isn't the point here. */
    private fun span(from: String, count: Int, language: String) =
        daysSpan(from, count, Locale.forLanguageTag(language)).replace(Regex("[\\u2009\\u202F\\u00A0]"), " ")

    // @feature:calendar.views
    @Test
    fun overTheNewYear() {
        assertEquals("28. Dez. – 3. Jan.", span("2026-12-28", 7, "de-DE"))
        assertEquals("28 Dec – 3 Jan", span("2026-12-28", 7, "en-GB"))
        assertEquals("Dec 28 – Jan 3", span("2026-12-28", 7, "en-US"))
        assertEquals("31. Dez. – 2. Jan.", span("2026-12-31", 3, "de-DE"))
    }

    @Test
    fun overTheEndOfAMonth() {
        assertEquals("29. Jan. – 4. Feb.", span("2027-01-29", 7, "de-DE"))
        assertEquals("29 Jan – 4 Feb", span("2027-01-29", 7, "en-GB"))
        // A leap year's last of February, from both sides.
        assertEquals("27. Feb. – 4. März", span("2028-02-27", 7, "de-DE"))
        assertEquals("27.–29. Feb.", span("2028-02-27", 3, "de-DE"))
    }

    @Test
    fun withinAMonth() {
        assertEquals("1.–3. Jan.", span("2027-01-01", 3, "de-DE"))
        assertEquals("1–3 Jan", span("2027-01-01", 3, "en-GB").replace(" – ", "–"))
        assertEquals("Jan 1 – 3", span("2027-01-01", 3, "en-US"))
    }
}
