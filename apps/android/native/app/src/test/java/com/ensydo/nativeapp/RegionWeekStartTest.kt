package com.ensydo.nativeapp

import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Test

/** The week start the shell sends the core's screens: the region's, as the web's `autoWeekStart`. */
class RegionWeekStartTest {
    @Test
    fun sundayRegionsStartOnSunday() {
        assertEquals(0, regionWeekStart(Locale.US))
        assertEquals(0, regionWeekStart(Locale.forLanguageTag("pt-BR")))
    }

    @Test
    fun otherRegionsStartOnMonday() {
        assertEquals(1, regionWeekStart(Locale.GERMANY))
        assertEquals(1, regionWeekStart(Locale.UK))
    }
}
