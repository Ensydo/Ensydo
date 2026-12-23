package com.ensydo.nativeapp

import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Test

/** Where "10/12" is 10 December (the web's `reading` in `lib/quickadd.ts`). */
class ReadingTest {
    // @feature:tasks.quick-add-parsing
    @Test
    fun onlyEnglishReadsTheMonthFirstAndOnlyWhereItsRegionDoesOrIsUnknown() {
        val read = listOf("en-US", "en-PH", "en", "en-GB", "en-AU", "de", "de-DE", "de-US").associateWith { AppViewModel.dayFirst(Locale.forLanguageTag(it)) }
        assertEquals(
            mapOf("en-US" to false, "en-PH" to false, "en" to false, "en-GB" to true, "en-AU" to true, "de" to true, "de-DE" to true, "de-US" to true),
            read,
        )
    }
}
