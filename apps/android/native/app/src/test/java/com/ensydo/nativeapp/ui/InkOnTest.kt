package com.ensydo.nativeapp.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Text on a coloured fill reads in both themes: white, or near-black where the fill is light. */
class InkOnTest {
    private fun contrast(a: Color, b: Color): Float {
        val (hi, lo) = listOf(a.luminance(), b.luminance()).sortedDescending()
        return (hi + 0.05f) / (lo + 0.05f)
    }

    @Test
    fun everyFillHasAtLeastThreeToOne() {
        for (c in listOf(EnsydoColors(dark = false), EnsydoColors(dark = true))) {
            for (fill in listOf(c.success, c.primary, c.destructive, c.info, c.warning, c.slate500)) {
                assertTrue("dark ${c.dark}: $fill", contrast(c.inkOn(fill), fill) >= 3f)
            }
        }
    }

    @Test
    fun theLightThemesRedKeepsWhite() = assertEquals(Color.White, EnsydoColors(dark = false).onDestructive)
}
