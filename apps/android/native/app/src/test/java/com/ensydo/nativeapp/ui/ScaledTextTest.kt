package com.ensydo.nativeapp.ui

import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

/** Settings › Text size: sp through the system's own font scale, then the text size's factor. */
class ScaledTextTest {
    /** A system font scale that isn't linear: 16 sp is 30 dp, anything else 2× (Android 14's kind). */
    private val system = object : Density {
        override val density = 2f
        override val fontScale = 1.5f
        override fun TextUnit.toDp(): Dp = if (value == 18f) 30.dp else (value * 2f).dp
        override fun Dp.toSp(): TextUnit = if (value == 30f) 18.sp else (value / 2f).sp
    }

    // @feature:settings.text-size
    @Test
    fun theSystemsConversionStaysAndTheSizeScalesOnIt() {
        val d = scaledText(system, 1.125f)
        // 16 sp at Extra large is 18 sp at the system's scale (its own curve: 30 dp, not 1.5 × 18).
        assertEquals(30.dp, with(d) { 16.sp.toDp() })
        assertEquals(16f, with(d) { 30.dp.toSp() }.value, 0.001f)
        assertEquals(1.5f * 1.125f, d.fontScale, 0.0001f)
        assertSame(system, scaledText(system, 1f))
    }
}
