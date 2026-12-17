package com.ensydo.nativeapp.ui

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The list editor's colours come from the core (the Rust library on the JVM: `-PrustLib`, skipped without it). */
// @feature:lists.edit
@RunWith(RobolectricTestRunner::class)
class ColorPickerRealCoreTest {
    @Test
    fun customStartsFromTheColoursHueAndKeepsItsStrength() = runBlocking {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)
        val custom = CoreColorPicker.pick("red", ColorPick.Custom)
        assertEquals("hue:25", custom.color)
        assertEquals(CustomHue(25, false), custom.panel.custom)
        assertEquals("hue:90:soft", CoreColorPicker.pick("hue:25:soft", ColorPick.Hue(92)).color)
        val sage = CoreColorPicker.pick("hue:25", ColorPick.Swatch("sage")).panel
        assertEquals(listOf("sage"), sage.swatches.filter { it.on }.map { it.color })
        assertEquals(null, sage.custom)
    }
}
