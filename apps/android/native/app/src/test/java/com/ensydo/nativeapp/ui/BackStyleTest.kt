package com.ensydo.nativeapp.ui

import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The styles of the back gesture to try (PlCJoX50), walked step by step. */
class BackStyleTest {
    private val steps = (0..100).map { it / 100f }
    // (Slide and Signal have their own: BackSlideTest.)
    private fun pages(sameSide: Boolean = false) = DevSwitches.BackPages.options.filter { it != BackSlide.PICK && it != BackShift.PICK }.map { o ->
        DevState().with(DevSwitches.BackPages, o).with(DevSwitches.BackPageSide, if (sameSide) "Same" else null).backPages()!!
    }
    private val sheets = DevSwitches.BackSheets.options.map { DevState().with(DevSwitches.BackSheets, it).backSheets()!! }
    private val cards = DevSwitches.BackCard.options.map { DevState().with(DevSwitches.BackCard, it).backCard()!! }

    private fun far(a: BackPose, b: BackPose) = maxOf(abs(a.x - b.x), abs(a.y - b.y), abs(a.scale - b.scale), abs(a.alpha - b.alpha))

    /** Nothing at rest is moved, and a hundredth of the way moves nothing by more than a few hundredths. */
    private fun smooth(what: String, pose: (v: Float, gone: Float) -> BackPose, starts: BackPose? = BackPose.Rest) {
        if (starts != null) assertEquals(what, starts, pose(0f, 0f))
        steps.zipWithNext { a, b -> assertTrue("$what held at $a", far(pose(a, 0f), pose(b, 0f)) < 0.06f) }
        // Let go anywhere: on from there.
        for (v in steps) steps.zipWithNext { a, b -> assertTrue("$what let go at $v, $a", far(pose(v, a), pose(v, b)) < 0.06f) }
    }

    @Test
    fun nothingJumpsInAnyStyle() {
        for (s in pages() + pages(sameSide = true)) {
            smooth("page ${s.pick}", { v, g -> BackPages.top(s, v, g) })
            smooth("below ${s.pick}", { v, g -> BackPages.under(s, v, g) }, starts = null)
        }
        for (s in sheets + cards) smooth("layer ${s.pick}", { v, g -> BackLayers.pose(s, v, g) })
    }

    @Test
    fun letGoThePageIsGoneAndTheOneBelowAtRest() {
        for (s in pages() + pages(sameSide = true)) for (v in steps.drop(1)) {
            assertTrue("${s.pick} at $v", BackPages.top(s, v, 1f).away())
            assertEquals("${s.pick} at $v", BackPose.Rest, BackPages.under(s, v, 1f))
            assertEquals("${s.pick} at $v", 0f, BackPages.dim(s, v, 1f), 0f)
        }
        for (s in sheets + cards) for (v in steps.drop(1)) {
            assertTrue("${s.pick} at $v", BackLayers.pose(s, v, 1f).away())
            assertEquals("${s.pick} at $v", 0f, BackLayers.veil(s, v, 1f), 0f)
        }
    }

    /** One that had faded under the finger ends transparent, most of it early (ksfwbE7V); one that stays solid goes off as it is. */
    @Test
    fun letGoWhatFadedGoesOnToNothing() {
        for (s in pages().map { it.copy(fade = 0.6f) }) for (v in steps.drop(1)) {
            val half = BackPages.top(s, v, Ease.Out.transform(0.5f)).alpha
            assertTrue("${s.pick} at $v: $half", half <= 0.2f)
            assertEquals("${s.pick} at $v", 0f, BackPages.top(s, v, 1f).alpha, 0.0001f)
        }
        for (s in (sheets + cards).map { it.copy(fade = 0.6f) }) for (v in steps.drop(1)) assertEquals("${s.pick} at $v", 0f, BackLayers.pose(s, v, 1f).alpha, 0.0001f)
        val solid = pages().first { it.pick == "B" }
        assertEquals(0f, solid.fade, 0f)
        assertEquals(1f, BackPages.top(solid, 0.5f, 1f).alpha, 0f)
    }

    /** The owner's: at the maximum the page is transparent and aside, the previous one in its place. */
    @Test
    fun slideAndFadeIsTransparentAtTheMaximum() {
        val s = pages().first()
        assertEquals("A", s.pick)
        val top = BackPages.top(s, 1f, 0f)
        assertEquals(0f, top.alpha, 0f)
        assertEquals(0.5f, top.x, 0f)
        assertEquals(-0.5f, BackPages.under(s, 0f, 0f).x, 0f)
        assertEquals(0f, BackPages.under(s, 1f, 0f).x, 0f)
        assertEquals("from the right", 0.5f, BackPages.under(s.copy(sameSide = true), 0f, 0f).x, 0f)
    }

    @Test
    fun theSlidersSetAStyleAndAreItsOwnUntilThen() {
        val dev = DevState().with(DevSwitches.BackPages, "D")
        assertEquals(15, backUsual(dev, DevSwitches.BackPageFar))
        assertEquals(BackStyle("D", 0.15f, 1f, 0.6f), dev.backPages())
        val set = dev.withValue(DevSwitches.BackPageFar, 40).withValue(DevSwitches.BackPageFade, 0).withValue(DevSwitches.BackPageReach, 20)
        assertEquals(BackStyle("D", 0.4f, 0f, 0.2f), set.backPages())
        assertEquals("full a fifth of the way", 1f, set.backPages()!!.held(0.2f), 0.001f)
        assertEquals("even", 0.5f, set.backPages()!!.held(0.1f), 0.001f)
        // All off: none.
        val off = DevState().withoutBackStyles()
        assertNull(off.backPages())
        assertNull(off.backSheets())
        assertNull(off.backCard())
        assertNull(off.backSheetPages())
    }

    /** What everyone has until something else is picked (7L1Metih): for pages the tryout page's Signal, 12 % each over all of the gesture. */
    @Test
    fun theUsualStyles() {
        val dev = DevState()
        assertEquals(BackStyle(BackShift.PICK, 0.12f, 1f, 1f, under = 0.12f), dev.backPages())
        assertEquals(BackSlide.PICK, dev.with(DevSwitches.BackPages, BackSlide.PICK).backPages()!!.pick)
        assertEquals(listOf("A", "A", "F"), listOf(dev.backSheets(), dev.backSheetPages(), dev.backCard()).map { it!!.pick })
        // Another pick stays, and so does Off.
        assertEquals("B", dev.with(DevSwitches.BackSheets, "B").backSheets()!!.pick)
        assertEquals(setOf("back-card=off"), dev.with(DevSwitches.BackCard, null).on)
    }

    /** With every slider at either end a layer is still somewhere on or off the screen, never nowhere. */
    @Test
    fun theSlidersEndsAreFine() {
        for (far in listOf(0f, 1f)) for (fade in listOf(0f, 1f)) for (o in pages() + sheets + cards) {
            val s = o.copy(far = far, fade = fade)
            for (v in steps) for (p in listOf(BackPages.top(s, v, 0f), BackPages.under(s, v, 0f), BackLayers.pose(s, v, 0f))) {
                assertTrue("${s.pick} $far $fade at $v: $p", p.scale >= 0.3f && p.alpha in 0f..1f)
            }
            assertTrue(BackPages.top(s, 1f, 1f).away() && BackLayers.pose(s, 1f, 1f).away())
        }
    }
}

/** The back gesture without any of its styles, as each was before one was the usual. */
internal fun DevState.withoutBackStyles() =
    listOf(DevSwitches.BackPages, DevSwitches.BackSheets, DevSwitches.BackSheetPages, DevSwitches.BackCard).fold(this) { d, s -> d.with(s, null) }
