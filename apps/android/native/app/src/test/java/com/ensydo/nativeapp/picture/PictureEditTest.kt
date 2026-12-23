package com.ensydo.nativeapp.picture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The picture editor's fingers, tools and history: a 400×300 picture on a 424×324 canvas, so it shows 1:1, 12 px in. */
// @feature:attachments.edit-picture
class PictureEditTest {
    private val edit = PictureEdit(400, 300).apply { canvas(424.0, 324.0, 1.0) }

    private fun p(x: Int, y: Int) = Pt(x.toDouble(), y.toDouble())

    private fun stroke(vararg at: Pt) {
        edit.down(1, at.first())
        at.drop(1).forEach { edit.move(1, it) }
        edit.up(1)
    }

    @Test
    fun aFingerDrawsOnlyOnceAToolIsPicked() {
        stroke(p(50, 50), p(100, 100))
        assertFalse(edit.changed)
        edit.draw(DrawTool.Arrow)
        stroke(p(52, 62), p(80, 90), p(112, 112))
        val mark = edit.doc.marks.single()
        assertEquals(DrawTool.Arrow, mark.tool)
        // In the picture's pixels, its two ends.
        assertEquals(listOf(p(40, 50), p(100, 100)), mark.pts)
        assertNull(edit.live)
    }

    @Test
    fun aTapWithTheBoxLeavesNothing() {
        edit.draw(DrawTool.Box)
        stroke(p(50, 50), p(52, 52))
        assertFalse(edit.changed)
        assertFalse(edit.canUndo)
    }

    // @feature:feedback.screenshot-redact
    @Test
    fun blackedOutPartsComeBackAsStepsToUndoAndASlipLeavesNothing() {
        val had = Area(10.0, 10.0, 50.0, 20.0)
        val edit = PictureEdit(400, 300, listOf(had)).apply { canvas(424.0, 324.0, 1.0); draw(DrawTool.Black) }
        assertFalse(edit.changed)
        fun stroke(from: Pt, to: Pt) { edit.down(1, from); edit.move(1, to); edit.up(1) }
        // Thinner than a finger could mean: nothing.
        stroke(p(100, 100), p(200, 102))
        assertFalse(edit.changed)
        // Backwards and over the picture's edge: only what's on it.
        stroke(p(112, 112), p(2, 62))
        assertEquals(listOf(had, Area(0.0, 50.0, 100.0, 50.0)), edit.blackedOut)
        // The app restarted: the same parts, still an edit.
        val back = PictureEdit(400, 300, listOf(had), edit.blackedOut)
        assertEquals(edit.blackedOut, back.blackedOut)
        assertTrue(back.changed)
        edit.undo()
        edit.undo()
        assertEquals(emptyList<Area>(), edit.blackedOut)
        assertTrue(edit.changed)
        assertFalse(edit.canUndo)
    }

    @Test
    fun undoAndRedoStepThroughAndANewMarkEndsTheRedo() {
        edit.draw(DrawTool.Pen)
        stroke(p(50, 50), p(90, 90))
        stroke(p(150, 50), p(190, 90))
        edit.undo()
        assertEquals(1, edit.doc.marks.size)
        edit.redo()
        assertEquals(2, edit.doc.marks.size)
        edit.undo()
        edit.undo()
        assertFalse(edit.changed)
        stroke(p(20, 20), p(60, 60))
        assertFalse(edit.canRedo)
        assertEquals(1, edit.doc.marks.size)
    }

    // @feature:attachments.edit-picture-pinch
    @Test
    fun theSecondFingerMakesItAPinchNotAStroke() {
        edit.draw(DrawTool.Pen)
        edit.down(1, p(162, 162))
        edit.move(1, p(182, 162))
        edit.down(2, p(242, 162))
        assertNull(edit.live)
        val before = edit.toScreen().scale
        val under = edit.toScreen().inverse().at(p(212, 162))
        edit.move(1, p(152, 162))
        edit.move(2, p(272, 162))
        assertEquals(2.0, edit.toScreen().scale / before, 1e-9)
        // What was between the fingers still is.
        val now = edit.toScreen().inverse().at(p(212, 162))
        assertEquals(under.x, now.x, 1e-6)
        assertEquals(under.y, now.y, 1e-6)
        // The finger that's left draws nothing until it lifts.
        edit.up(2)
        edit.move(1, p(50, 50))
        edit.up(1)
        assertFalse(edit.changed)
        stroke(p(100, 100), p(140, 140))
        assertEquals(1, edit.doc.marks.size)
    }

    // @feature:attachments.edit-picture-pinch
    @Test
    fun aPinchNeverGoesSmallerThanTheWholePicture() {
        edit.draw(DrawTool.Pen)
        val before = edit.toScreen()
        edit.down(1, p(50, 50))
        edit.down(2, p(350, 250))
        edit.move(2, p(100, 100))
        assertEquals(before, edit.toScreen())
    }

    @Test
    fun aLineIsAsWideInThePictureAsItLooksZoomed() {
        edit.draw(DrawTool.Pen)
        edit.down(1, p(162, 162))
        edit.down(2, p(262, 162))
        edit.move(1, p(112, 162))
        edit.move(2, p(312, 162))
        edit.up(2)
        edit.up(1)
        stroke(p(100, 100), p(140, 140))
        assertEquals(PictureEdit.SIZES[1] / 2.0, edit.doc.marks.single().size, 1e-9)
    }

    @Test
    fun zoomingInDoesntMakeTheBlursSquaresSmaller() {
        edit.draw(DrawTool.Blur)
        stroke(p(100, 100), p(140, 140))
        edit.down(1, p(162, 162))
        edit.down(2, p(262, 162))
        edit.move(1, p(12, 162))
        edit.move(2, p(412, 162))
        edit.up(2)
        edit.up(1)
        stroke(p(100, 100), p(140, 140))
        val (whole, zoomed) = edit.doc.marks.map { it.size }
        assertEquals(whole, zoomed, 0.0)
    }

    @Test
    fun draggingTheCropIsOneStepAndASecondFingerTakesItBack() {
        edit.canvas(456.0, 356.0, 1.0)
        edit.crop()
        // Cropping leaves room around: 28 px.
        stroke(p(28, 28), p(60, 50), p(128, 78))
        assertEquals(Area(100.0, 50.0, 300.0, 250.0), edit.doc.crop)
        edit.undo()
        assertFalse(edit.changed)
        edit.down(1, p(28, 28))
        edit.move(1, p(128, 78))
        edit.down(2, p(200, 200))
        assertFalse(edit.changed)
        assertFalse(edit.cropping)
        edit.move(1, p(200, 200))
        edit.up(2)
        edit.move(1, p(210, 210))
        edit.up(1)
        assertFalse(edit.changed)
    }

    @Test
    fun aTouchTakenAwayLeavesNothing() {
        edit.canvas(456.0, 356.0, 1.0)
        edit.crop()
        edit.down(1, p(28, 28))
        edit.move(1, p(128, 78))
        edit.cancelled()
        assertFalse(edit.changed)
        edit.draw(DrawTool.Pen)
        edit.down(1, p(28, 28))
        edit.cancelled()
        assertNull(edit.live)
        assertFalse(edit.changed)
    }

    @Test
    fun rotateTurnsTheLockedAspectAndResetTakesBoth() {
        edit.crop()
        edit.lock(4.0 / 3)
        // The picture is 4:3 already: nothing to undo.
        assertFalse(edit.canUndo)
        edit.lock(16.0 / 9)
        edit.rotate()
        assertEquals(9.0 / 16, edit.aspect!!, 1e-9)
        assertEquals(9.0 / 16, edit.doc.crop.w / edit.doc.crop.h, 1e-9)
        assertTrue(edit.cropped)
        edit.resetCrop()
        assertNull(edit.aspect)
        assertFalse(edit.cropped)
        assertFalse(edit.changed)
        assertTrue(edit.canUndo)
    }

    @Test
    fun leavingAsksOnlyWithEdits() {
        var left = 0
        edit.leave { left++ }
        assertEquals(1, left)
        edit.rotate()
        edit.leave { left++ }
        assertEquals(1, left)
        assertTrue(edit.asking)
    }
}
