package com.ensydo.nativeapp.screens.routines

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The amount typed in a day's sheet (gu2BJ9B8: German's "1,5" was thrown away). */
class RoutineAmountTest {
    @Test
    fun aCommaIsADecimalMarkOnlyWhereTheLanguageWritesItSo() {
        assertEquals(1.5, amountOf(" 1,5 ", comma = true)!!, 0.0)
        assertEquals(1.5, amountOf("1.5", comma = true)!!, 0.0)
        assertEquals(1.5, amountOf("1.5", comma = false)!!, 0.0)
        assertNull("not 1", amountOf("1,000", comma = false))
        assertNull(amountOf("", comma = true))
    }
}
