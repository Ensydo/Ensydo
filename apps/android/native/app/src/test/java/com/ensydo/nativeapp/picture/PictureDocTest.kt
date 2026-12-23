package com.ensydo.nativeapp.picture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The picture editor's model: the cases of the web's `image-edit.test.ts`. */
// @feature:attachments.edit-picture
class PictureDocTest {
    private fun same(x: Double, y: Double, p: Pt) {
        assertEquals(x, p.x, 1e-9)
        assertEquals(y, p.y, 1e-9)
    }

    @Test
    fun turnsAQuarterCounterClockwise() {
        val one = turned(1, 400, 300)
        assertEquals(300.0 to 400.0, one.w to one.h)
        // The top left corner goes to the bottom left.
        same(0.0, 400.0, one.matrix.at(Pt(0.0, 0.0)))
        same(0.0, 0.0, one.matrix.at(Pt(400.0, 0.0)))
        same(300.0, 0.0, one.matrix.at(Pt(400.0, 300.0)))
        same(33.0, 44.0, turned(4, 400, 300).matrix.at(Pt(33.0, 44.0)))
        same(400.0, 300.0, turned(2, 400, 300).matrix.at(Pt(0.0, 0.0)))
    }

    @Test
    fun multipliesTheRightOneFirst() {
        val scale = Affine.scaled(2.0)
        val move = Affine(1.0, 0.0, 0.0, 1.0, 10.0, 0.0)
        same(22.0, 2.0, (scale * move).at(Pt(1.0, 1.0)))
        same(12.0, 2.0, (move * scale).at(Pt(1.0, 1.0)))
        val m = scale * move * turned(1, 400, 300).matrix
        same(33.0, 44.0, m.inverse().at(m.at(Pt(33.0, 44.0))))
        assertEquals(2.0, m.scale, 1e-9)
    }

    @Test
    fun turnsTheCropWithThePicture() {
        val doc = PictureDoc(400, 300).copy(crop = Area(10.0, 20.0, 100.0, 50.0))
        val turned = doc.rotated(400, 300)
        assertEquals(1, turned.turns)
        assertEquals(Area(20.0, 290.0, 50.0, 100.0), turned.crop)
        same(20.0, 290.0, turned(1, 400, 300).matrix.at(Pt(110.0, 20.0)))
        assertEquals(doc, (1..4).fold(doc) { d, _ -> d.rotated(400, 300) })
    }

    @Test
    fun fitsAnAspectIntoTheCrop() {
        val all = Area(0.0, 0.0, 400.0, 300.0)
        assertEquals(Area(50.0, 0.0, 300.0, 300.0), all.withAspect(1.0))
        assertEquals(Area(0.0, 37.5, 400.0, 225.0), all.withAspect(16.0 / 9))
        assertTrue(all.isFull(400.0, 300.0))
        assertFalse(Area(50.0, 0.0, 300.0, 300.0).isFull(400.0, 300.0))
    }

    @Test
    fun grabsCornersSidesOrTheMiddle() {
        val r = Area(100.0, 100.0, 200.0, 200.0)
        fun grip(x: Int, y: Int, locked: Boolean = false) = gripOf(r, Pt(x.toDouble(), y.toDouble()), locked, 28.0)
        assertEquals(Grip(left = true, top = true), grip(102, 98))
        assertEquals(Grip(right = true, bottom = true), grip(298, 302))
        assertEquals(Grip(top = true), grip(200, 101))
        assertEquals(Grip.Move, grip(200, 101, locked = true))
        assertEquals(Grip.Move, grip(200, 200))
        assertNull(grip(10, 10))
    }

    @Test
    fun dragsTheCropInsideThePicture() {
        val o = Area(0.0, 0.0, 400.0, 300.0)
        fun Area.by(g: Grip, x: Int, y: Int, aspect: Double? = null) = dragged(g, Pt(x.toDouble(), y.toDouble()), 400.0, 300.0, 10.0, aspect)
        assertEquals(o, o.by(Grip.Move, 50, 50))
        assertEquals(Area(100.0, 0.0, 300.0, 300.0), o.by(Grip(left = true), 100, 0))
        assertEquals(10.0, o.by(Grip(left = true), 395, 0).w, 1e-9)
        val small = Area(100.0, 100.0, 100.0, 100.0)
        assertEquals(Area(300.0, 0.0, 100.0, 100.0), small.by(Grip.Move, 500, -500))
        // Square: both sides grow, stopped by the bottom.
        assertEquals(Area(100.0, 100.0, 200.0, 200.0), small.by(Grip(right = true, bottom = true), 300, 0, 1.0))
        // From the top left, the bottom right corner stays.
        assertEquals(Area(50.0, 50.0, 150.0, 150.0), small.by(Grip(left = true, top = true), -50, -10, 1.0))
    }

    @Test
    fun aTapIsAPenDotAndNothingElse() {
        fun mark(tool: DrawTool, vararg p: Pt) = Mark(tool, 0, 5.0, p.toList())
        assertTrue(mark(DrawTool.Box, Pt(0.0, 0.0), Pt(3.0, 3.0)).tiny)
        assertFalse(mark(DrawTool.Box, Pt(0.0, 0.0), Pt(30.0, 3.0)).tiny)
        assertFalse(mark(DrawTool.Pen, Pt(0.0, 0.0)).tiny)
    }

    @Test
    fun savesPngAndJpegAsTheyWereTheRestAsJpeg() {
        assertTrue(PictureFormat.editable("image/png"))
        assertFalse(PictureFormat.editable("image/heic"))
        assertFalse(PictureFormat.editable("image/gif"))
        assertEquals(PictureOutput("image/png", "shot.png"), PictureFormat.output("image/png", "shot.png"))
        assertEquals(PictureOutput("image/jpeg", "a.jpeg"), PictureFormat.output("image/jpeg", "a.jpeg"))
        assertEquals(PictureOutput("image/jpeg", "pic.jpg"), PictureFormat.output("image/webp", "pic.webp"))
        assertEquals(PictureOutput("image/jpeg", "picture.jpg"), PictureFormat.output("image/webp", ".webp"))
        assertEquals(OutputSize(4096, 3072, 0.512), PictureFormat.size(Area(0.0, 0.0, 8000.0, 6000.0)))
        assertEquals(OutputSize(100, 51, 1.0), PictureFormat.size(Area(3.0, 4.0, 100.4, 50.6)))
    }
}
