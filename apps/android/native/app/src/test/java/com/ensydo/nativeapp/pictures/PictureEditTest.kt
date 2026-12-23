package com.ensydo.nativeapp.pictures

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The picture editor's geometry: the web's `image-edit.test.ts`, case by case. */
// @feature:attachments.edit-picture
class PictureEditTest {
    private fun near(x: Double, y: Double, p: Pt) {
        assertEquals(x, p.x, 1e-9)
        assertEquals(y, p.y, 1e-9)
    }

    private fun r(x: Number, y: Number, w: Number, h: Number) = Rect(x.toDouble(), y.toDouble(), w.toDouble(), h.toDouble())

    private fun p(x: Number, y: Number) = Pt(x.toDouble(), y.toDouble())

    @Test
    fun turnsAQuarterCounterClockwiseTheTopLeftCornerGoesToTheBottomLeft() {
        val one = work(1, 400, 300)
        assertEquals(300.0 to 400.0, one.w to one.h)
        near(0.0, 400.0, one.r(p(0, 0)))
        near(0.0, 0.0, one.r(p(400, 0)))
        near(300.0, 0.0, one.r(p(400, 300)))
        // Four turns are none; twice is upside down.
        near(33.0, 44.0, work(4, 400, 300).r(p(33, 44)))
        near(400.0, 300.0, work(2, 400, 300).r(p(0, 0)))
    }

    @Test
    fun multipliesMatricesTheRightOneFirst() {
        val scale = Mat.scale(2.0)
        val move = Mat(1.0, 0.0, 0.0, 1.0, 10.0, 0.0)
        near(22.0, 2.0, (scale * move)(p(1, 1)))
        near(12.0, 2.0, (move * scale)(p(1, 1)))
        val m = scale * move * work(1, 400, 300).r
        near(33.0, 44.0, m.inverse()(m(p(33, 44))))
        assertEquals(2.0, m.scale, 0.0)
    }

    @Test
    fun turnsTheCropWithThePictureTheSamePixelsStayInIt() {
        val doc = newDoc(400, 300).copy(crop = r(10, 20, 100, 50))
        val turned = rotated(doc, 400, 300)
        assertEquals(1, turned.turns)
        assertEquals(r(20, 290, 50, 100), turned.crop)
        near(20.0, 290.0, work(1, 400, 300).r(p(110, 20)))
        var d = doc
        repeat(4) { d = rotated(d, 400, 300) }
        assertEquals(doc, d)
    }

    @Test
    fun fitsAnAspectIntoTheCropCentred() {
        assertEquals(r(50, 0, 300, 300), withAspect(r(0, 0, 400, 300), 1.0))
        assertEquals(r(0, 37.5, 400, 225), withAspect(r(0, 0, 400, 300), 16 / 9.0))
        assertTrue(isFull(r(0, 0, 400, 300), 400.0, 300.0))
        assertFalse(isFull(r(50, 0, 300, 300), 400.0, 300.0))
    }

    @Test
    fun grabsCornersEdgesOrTheMiddleALockedAspectOnlyByCorners() {
        val c = r(100, 100, 200, 200)
        assertEquals(Grip(left = true, top = true), grip(c, p(102, 98), false))
        assertEquals(Grip(right = true, bottom = true), grip(c, p(298, 302), false))
        assertEquals(Grip(right = true, bottom = true), grip(c, p(298, 302), true))
        assertEquals(Grip(top = true), grip(c, p(200, 101), false))
        assertEquals(Grip.Move, grip(c, p(200, 101), true))
        assertEquals(Grip.Move, grip(c, p(200, 200), false))
        assertNull(grip(c, p(10, 10), false))
        // Beside a locked edge, outside the crop: nothing.
        assertNull(grip(c, p(200, 90), true))
    }

    @Test
    fun dragsTheCropInsideThePictureAtLeastTheMinimumKeepingALockedAspect() {
        val o = r(0, 0, 400, 300)
        fun drag(o: Rect, g: Grip, x: Number, y: Number, aspect: Double? = null) = dragged(o, g, p(x, y), 400.0, 300.0, 10.0, aspect)
        val left = Grip(left = true)
        assertEquals(o, drag(o, Grip.Move, 50, 50))
        assertEquals(r(100, 0, 300, 300), drag(o, left, 100, 0))
        assertEquals(10.0, drag(o, left, 395, 0).w, 0.0)
        val small = r(100, 100, 100, 100)
        assertEquals(r(300, 0, 100, 100), drag(small, Grip.Move, 500, -500))
        // Square: the bottom right corner pulled right grows both sides, stopped by the bottom.
        assertEquals(r(100, 100, 200, 200), drag(small, Grip(right = true, bottom = true), 300, 0, 1.0))
        // From the top left, the bottom right corner stays.
        val tl = drag(small, Grip(left = true, top = true), -50, -10, 1.0)
        assertEquals(listOf(200.0, 200.0, 150.0), listOf(tl.x + tl.w, tl.y + tl.h, tl.w))
    }

    @Test
    fun dropsTapsWithTheArrowBoxAndBlurNotAPenDot() {
        assertTrue(tiny(Op(DrawTool.Box, 0, 5.0, listOf(p(0, 0), p(3, 3)))))
        assertFalse(tiny(Op(DrawTool.Box, 0, 5.0, listOf(p(0, 0), p(30, 3)))))
        assertFalse(tiny(Op(DrawTool.Pen, 0, 5.0, listOf(p(0, 0)))))
    }

    @Test
    fun savesPngAndJpegAsTheyWereTheRestAsJpegAtMost4096Px() {
        assertTrue(editable("image/png"))
        assertFalse(editable("image/heic"))
        assertFalse(editable("image/gif"))
        fun out(type: String, name: String) = output(type, name).let { it.type to it.name }
        assertEquals("image/png" to "shot.png", out("image/png", "shot.png"))
        assertEquals("image/jpeg" to "a.jpeg", out("image/jpeg", "a.jpeg"))
        assertEquals("image/jpeg" to "pic.jpg", out("image/webp", "pic.webp"))
        assertEquals("image/jpeg" to "picture.jpg", out("image/webp", ".webp"))
        assertEquals(OutputSize(4096, 3072, 0.512), outputSize(r(0, 0, 8000, 6000)))
        assertEquals(OutputSize(100, 51, 1.0), outputSize(r(3, 4, 100.4, 50.6)))
    }

    @Test
    fun aBlursSquaresLieOnThePictureOnly() {
        fun blur(a: Pt, b: Pt) = Op(DrawTool.Blur, 0, 10.0, listOf(a, b))
        assertEquals(Squares(0.0, 20.0, 60.0, 24.0, 5, 2), squares(blur(p(60, 44), p(-30, 20)), 400, 300))
        assertNull(squares(blur(p(-60, 0), p(-3, 90)), 400, 300))
    }
}
