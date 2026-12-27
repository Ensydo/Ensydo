package com.ensydo.nativeapp.ui

import androidx.compose.ui.unit.dp
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The back gesture's "Slide" (q18ditIG), walked step by step over its sliders. */
class BackSlideTest {
    private val parts = listOf(0f, 0.15f, 0.4f, 1f)
    private val styles = parts.flatMap { far -> parts.flatMap { under -> parts.map { fade -> BackStyle(BackSlide.PICK, far, fade, 0.6f, under = under, dark = 0.6f) } } }
    private val steps = (0..50).map { it / 50f }

    @Test
    fun underTheFingerBothGoToTheRightAndThePreviousOneIsSolid() {
        for (s in styles) {
            assertEquals(BackPose.Rest, BackPages.top(s, 0f, 0f))
            assertEquals("starts aside", -s.under, BackPages.under(s, 0f, 0f).x, 0f)
            assertEquals("in its place at the maximum", BackPose.Rest, BackPages.under(s, 1f, 0f).copy(x = BackPages.under(s, 1f, 0f).x + 0f))
            assertEquals(0f, BackSlide.dim(s, 1f), 0f)
            steps.zipWithNext { a, b ->
                assertTrue(BackPages.top(s, b, 0f).x >= BackPages.top(s, a, 0f).x)
                assertTrue(BackPages.under(s, b, 0f).x >= BackPages.under(s, a, 0f).x)
                assertEquals(1f, BackPages.under(s, a, 0f).alpha, 0f)
            }
        }
    }

    /** From anywhere, at any speed: it starts where the finger had it, never goes back or jumps, and ends off the screen over the one at rest. */
    @Test
    fun letGoItGoesOnFromTheFingerToTheEnd() {
        for (s in styles) for (v in listOf(0f, 0.01f, 0.3f, 0.99f, 1f)) for (speed in listOf(-0.01f, 0f, 0.002f, 0.05f)) {
            val what = "$s from $v at $speed"
            val out = SlideOut(s, v, speed)
            assertTrue(what, out.ms in 0..BackSlide.MS)
            assertEquals(what, BackPages.top(s, v, 0f).x, BackSlide.top(s, out.v(0f), out.gone(0f)).x, if (out.ms == 0) 1f else 0.001f)
            val walk = (0..out.ms).map { t -> BackSlide.top(s, out.v(t.toFloat()), out.gone(t.toFloat())) to BackSlide.under(s, out.v(t.toFloat())) }
            walk.zipWithNext { a, b ->
                assertTrue("$what: top", b.first.x - a.first.x in -0.001f..0.03f)
                assertTrue("$what: below", b.second.x - a.second.x in -0.001f..0.03f)
            }
            val end = out.ms.toFloat()
            assertTrue(what, BackSlide.top(s, out.v(end), out.gone(end), out.fading(end)).away())
            assertEquals(what, 0f, BackSlide.under(s, out.v(end)).x, 0.0001f)
        }
    }

    /** From any point and speed, one that fades goes from the opacity it was left at to nothing, well before the page below is in place (ksfwbE7V). */
    @Test
    fun letGoItFadesFromWhereItWasToNothingBeforeTheSlideEnds() {
        for (s in styles) for (v in listOf(0f, 0.01f, 0.3f, 0.5f, 0.9f, 1f)) for (speed in listOf(-0.01f, 0f, 0.002f, 0.05f)) {
            val what = "$s from $v at $speed"
            val out = SlideOut(s, v, speed)
            val walk = (0..out.ms).map { t -> BackSlide.top(s, out.v(t.toFloat()), out.gone(t.toFloat()), out.fading(t.toFloat())).alpha }
            if (s.fade == 0f) assertTrue("$what stays solid", walk.all { it == 1f })
            if (s.fade == 0f || v == 0f || out.ms == 0) continue
            assertEquals(what, 1f - s.fade * v, walk.first(), 0.001f)
            walk.zipWithNext { a, b -> assertTrue("$what: $walk", a - b in 0f..0.04f) }
            // (With the one below in place already, the fade is all that's left.)
            val by = if (v == 1f) out.ms else minOf(BackSlide.FADE_MS, out.ms * 0.62f).toInt() + 1
            assertTrue("$what: ${out.ms} ms", by <= BackSlide.FADE_MS + 1)
            assertEquals("$what: $walk", 0f, walk[by], 0f)
            // Its shadow goes with it, never stronger again.
            val shadows = (0..out.ms).map { t -> BackSlide.shadow(s, out.v(t.toFloat()), out.gone(t.toFloat()), out.fading(t.toFloat())) }
            assertTrue(what, shadows.zip(walk).all { (shadow, alpha) -> shadow <= 0.22f * alpha + 0.0001f })
            assertEquals(what, 0f, shadows.last(), 0f)
        }
    }

    /** The Back button has no opacity a finger left it at: it fades as it goes. */
    @Test
    fun theBackButtonFadesAlongTheWay() {
        val s = BackStyle(BackSlide.PICK, 0.4f, 1f, 0.6f, under = 0.3f)
        val out = SlideOut(s, 0f, 0f)
        for (t in 0..out.ms) assertEquals(1f - out.v(t.toFloat()), BackSlide.top(s, out.v(t.toFloat()), out.gone(t.toFloat()), out.fading(t.toFloat())).alpha, 0.001f)
    }

    @Test
    fun bothGoOnAtTheFingersSpeed() {
        val s = BackStyle(BackSlide.PICK, 0.4f, 0f, 0.6f, under = 0.3f)
        val out = SlideOut(s, 0.5f, 0.01f)
        fun speed(x: (Float) -> Float) = (x(2f) - x(0f)) / 2f
        assertEquals(0.4f * 0.01f, speed { BackSlide.top(s, out.v(it), out.gone(it)).x }, 0.0004f)
        assertEquals(0.3f * 0.01f, speed { BackSlide.under(s, out.v(it)).x }, 0.0003f)
    }

    @Test
    fun theTryoutsNumbersAreTheUsualOnesAndTheFirstPresets() {
        for (t in listOf(SlideTuning.Pages, SlideTuning.SheetPages)) {
            assertEquals(t.presets.first().second, t.now(DevState()))
            for ((name, values) in t.presets) {
                val dev = t.set(DevState().with(t.choice, BackSlide.PICK), values)
                assertEquals(name, values, t.now(dev))
                t.sliders.zip(values).forEach { (s, v) -> assertTrue("$name ${s.name}", v in s.range!!) }
            }
        }
        val pages = DevState().with(DevSwitches.BackPages, BackSlide.PICK).backPages()!!
        assertEquals(listOf(0.15f, 0.15f, 1f, 0.5f, 0f), listOf(pages.far, pages.under, pages.fade, pages.reach, pages.dark))
        val sheet = DevState().with(DevSwitches.BackSheetPages, BackSlide.PICK).backSheetPages()!!
        assertEquals(listOf(1f, 0.25f, 0f, 0.6f, 0f), listOf(sheet.far, sheet.under, sheet.fade, sheet.reach, sheet.dark))
    }

    /** Signal's: both the same 48 dp to the right, one fading out as the other fades in, and there it stops. */
    @Test
    fun signalMovesBothTheSameWayAndStops() {
        val s = DevState().with(DevSwitches.BackPages, BackShift.PICK).backPages()!!
        assertEquals(BackPose.Rest, BackPages.top(s, 0f, 0f))
        assertEquals(BackPose(shift = 48.dp, alpha = 0f), BackPages.top(s, 1f, 0f))
        assertEquals(BackPose(shift = (-48).dp, alpha = 0f), BackPages.under(s, 0f, 0f))
        assertEquals(1f, BackPages.under(s, 1f, 0f).alpha, 0f)
        for (i in 0..100) {
            val (top, under) = BackPages.top(s, i / 100f, 0f) to BackPages.under(s, i / 100f, 0f)
            assertEquals("side by side", 48f, (top.shift - under.shift).value, 0.001f)
            assertEquals("one for the other", 1f, top.alpha + under.alpha, 0.001f)
        }
        assertEquals("its curve", 0.78f, BackPages.under(s, 0.5f, 0f).alpha, 0.01f)
    }

    /** Another style's sliders aren't Slide's, nor the other way round. */
    @Test
    fun onlyItsOwnSlidersAreListed() {
        val slide = DevState().with(DevSwitches.BackPages, BackSlide.PICK).withValue(DevSwitches.BackPageFar, 90)
        assertEquals(0.15f, slide.backPages()!!.far, 0f)
        assertFalse(DevSwitches.BackPageFar.listed!!(slide))
        assertTrue(DevSwitches.backPagesSlide.all { it.listed!!(slide) } && DevSwitches.backSheetPagesSlide.none { it.listed!!(slide) })
        val a = DevState().with(DevSwitches.BackPages, "A")
        assertTrue(DevSwitches.BackPageFar.listed!!(a) && DevSwitches.backPagesSlide.none { it.listed!!(a) })
        assertTrue(DevSwitches.backPagesSlide.none { it.listed!!(DevState().withoutBackStyles()) })
        // Signal has none at all.
        val signal = DevState().with(DevSwitches.BackPages, BackShift.PICK)
        assertTrue((DevSwitches.backPagesSlide + DevSwitches.BackPageFar + DevSwitches.BackPageFade + DevSwitches.BackPageReach + DevSwitches.BackPageSide).none { it.listed!!(signal) })
        assertTrue(abs(a.backPages()!!.far - 0.5f) < 0.001f)
    }
}
