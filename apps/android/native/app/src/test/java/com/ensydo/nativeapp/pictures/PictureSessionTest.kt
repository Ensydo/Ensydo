package com.ensydo.nativeapp.pictures

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** What the fingers do to a picture being edited: draw, crop, pinch; and the undo of it all. */
// @feature:attachments.edit-picture
@RunWith(RobolectricTestRunner::class)
class PictureSessionTest {
    /** A 400×200 picture on a 424×424 canvas: at 1× it's 1:1, its corner at (12, 112). */
    private val s = PictureSession("task", "a1", "t1.plain", File("t1.plain"), "Photo.jpg", "image/jpeg", comment = false).apply {
        measured(424.0, 424.0)
        loaded(Picture(400, 200, 1, emptyList()))
    }

    private fun drag(vararg at: Pt, finger: Long = 1) {
        s.down(finger, at.first())
        at.drop(1).forEach { s.move(finger, it) }
        s.up(finger)
    }

    @Test
    fun untouchedItsUnchangedAndAFingerDrawsNothing() {
        drag(Pt(100.0, 200.0), Pt(200.0, 200.0))
        assertFalse(s.changed)
        assertFalse(s.canUndo)
    }

    @Test
    fun aPenDrawsInThePicturesPixelsWithUndoAndRedo() {
        s.choose(EditTab.Draw)
        drag(Pt(112.0, 212.0), Pt(162.0, 212.0), Pt(162.5, 212.0), Pt(212.0, 232.0))
        val op = s.doc.ops.single()
        // A point less than a step from the last isn't kept.
        assertEquals(listOf(Pt(100.0, 100.0), Pt(150.0, 100.0), Pt(200.0, 120.0)), op.pts)
        assertEquals(6.0, op.size, 1e-9)
        assertTrue(s.changed)
        s.undo()
        assertFalse(s.changed)
        assertTrue(s.canRedo)
        s.redo()
        assertEquals(op, s.doc.ops.single())
    }

    @Test
    fun aTapWithABoxDrawsNothing() {
        s.choose(DrawTool.Box)
        drag(Pt(112.0, 212.0), Pt(113.0, 212.0))
        assertFalse(s.canUndo)
    }

    @Test
    fun aCornerPullsTheCropAndAFrameMoves() {
        s.choose(EditTab.Crop)
        // Cropping leaves more room around it: 368 dp for 400 pixels.
        val c = s.screenCrop()
        val k = c.w / 400
        s.down(1, Pt(c.x, c.y))
        assertTrue(s.draggingCrop)
        s.move(1, Pt(c.x + 100 * k, c.y + 50 * k))
        s.up(1)
        val crop = s.doc.crop
        assertEquals(100.0, crop.x, 1e-6)
        assertEquals(50.0, crop.y, 1e-6)
        assertEquals(300.0, crop.w, 1e-6)
        assertEquals(150.0, crop.h, 1e-6)
        assertFalse(s.whole)
        s.resetCrop()
        assertTrue(s.whole)
        // The reset is a step of its own.
        s.undo()
        assertEquals(crop, s.doc.crop)
    }

    @Test
    fun turnedALockedShapeTurnsWithIt() {
        s.choose(EditTab.Crop)
        s.lock(16 / 9.0)
        assertEquals(16 / 9.0, s.doc.crop.w / s.doc.crop.h, 1e-6)
        s.rotate()
        assertEquals(9 / 16.0, s.doc.crop.w / s.doc.crop.h, 1e-6)
        assertEquals(9 / 16.0, s.aspect!!, 1e-6)
    }

    // @feature:attachments.edit-picture-pinch
    @Test
    fun aSecondFingerPinchesAndDropsTheMarkTheFirstBegan() {
        s.choose(EditTab.Draw)
        val before = s.toScreen()
        val middle = before.inverse()(Pt(212.0, 212.0))
        s.down(1, Pt(162.0, 212.0))
        s.move(1, Pt(170.0, 212.0))
        s.down(2, Pt(254.0, 212.0))
        assertNull(s.live)
        // Twice as far apart, the same middle: twice as big, the middle where it was.
        s.move(1, Pt(128.0, 212.0))
        s.move(2, Pt(296.0, 212.0))
        assertEquals(2 * before.scale, s.toScreen().scale, 1e-6)
        assertEquals(middle.x, s.toScreen().inverse()(Pt(212.0, 212.0)).x, 1e-6)
        // The finger left draws nothing until it lifts.
        s.up(2)
        s.move(1, Pt(200.0, 250.0))
        s.up(1)
        assertTrue(s.doc.ops.isEmpty())
        drag(Pt(150.0, 212.0), Pt(250.0, 212.0))
        assertEquals(1, s.doc.ops.size)
        // Out again: never smaller than the whole.
        s.zoomBy(0.01)
        assertEquals(before.scale, s.toScreen().scale, 1e-9)
        s.zoomBy(100.0)
        assertEquals(8 * before.scale, s.toScreen().scale, 1e-6)
    }

    @Test
    fun whatTheSystemTakesNeverWas() {
        s.choose(EditTab.Draw)
        s.down(1, Pt(112.0, 212.0))
        s.move(1, Pt(212.0, 212.0))
        s.cancel()
        assertFalse(s.canUndo)
        s.choose(EditTab.Crop)
        val c = s.screenCrop()
        s.down(1, Pt(c.x, c.y))
        s.move(1, Pt(c.x + 50, c.y + 50))
        s.cancel()
        assertTrue(s.whole)
        assertFalse(s.canUndo)
    }

    @Test
    fun undoWaitsForTheFingerThatDraws() {
        s.choose(EditTab.Draw)
        drag(Pt(112.0, 212.0), Pt(212.0, 212.0))
        s.down(1, Pt(112.0, 230.0))
        s.undo()
        assertEquals(1, s.doc.ops.size)
        s.up(1)
        assertEquals(2, s.doc.ops.size)
    }
}
