package com.ensydo.nativeapp.pictures

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.media.ExifInterface
import java.io.File
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

/** The edited picture's pixels: turned as its EXIF says, cropped, drawn on, blurred beyond reading. */
// @feature:attachments.edit-picture
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PictureRenderTest {
    @get:Rule
    val dir = TemporaryFolder()

    /** A picture of four quarters: red, green, blue, white (left to right, top to bottom). */
    private fun quarters(w: Int, h: Int): Bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).also { b ->
        val c = Canvas(b)
        listOf(Color.RED, Color.GREEN, Color.BLUE, Color.WHITE).forEachIndexed { i, ink ->
            val x = (i % 2) * w / 2f
            val y = (i / 2) * h / 2f
            c.drawRect(x, y, x + w / 2f, y + h / 2f, Paint().apply { color = ink })
        }
    }

    private fun file(b: Bitmap, png: Boolean = true): File = dir.newFile().also { f ->
        f.outputStream().use { b.compress(if (png) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG, 100, it) }
    }

    private fun rendered(f: File, type: String = "image/png", edit: (Doc, Picture) -> Doc = { d, _ -> d }): Bitmap {
        val p = loadPicture(f)!!
        val bytes = renderPicture(p, f, edit(newDoc(p.width, p.height), p), type)
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    }

    private fun near(want: Int, got: Int) {
        val far = maxOf(abs(Color.red(want) - Color.red(got)), abs(Color.green(want) - Color.green(got)), abs(Color.blue(want) - Color.blue(got)))
        assertTrue("wanted ${Integer.toHexString(want)}, got ${Integer.toHexString(got)}", far < 40)
    }

    @Test
    fun theUneditedPictureIsItself() {
        val out = rendered(file(quarters(80, 40)))
        assertEquals(80 to 40, out.width to out.height)
        near(Color.RED, out.getPixel(10, 10))
        near(Color.WHITE, out.getPixel(70, 30))
    }

    @Test
    fun itsExifTurnsIt() {
        // 6: the phone was held upright; the stored picture lies on its left side.
        val f = file(quarters(80, 40), png = false)
        ExifInterface(f.path).apply { setAttribute(ExifInterface.TAG_ORIENTATION, "6"); saveAttributes() }
        val p = loadPicture(f)!!
        assertEquals(40 to 80, p.width to p.height)
        val out = rendered(f, "image/jpeg")
        near(Color.BLUE, out.getPixel(5, 10))
        near(Color.RED, out.getPixel(35, 10))
        near(Color.WHITE, out.getPixel(5, 70))
        near(Color.GREEN, out.getPixel(35, 70))
    }

    @Test
    fun everyExifOrientationKeepsThePictureInItsFrame() {
        for (o in 1..8) {
            val m = upright(o, 80, 40)
            val (w, h) = if (o >= 5) 40.0 to 80.0 else 80.0 to 40.0
            val corners = listOf(Pt(0.0, 0.0), Pt(80.0, 0.0), Pt(0.0, 40.0), Pt(80.0, 40.0)).map { m(it) }
            assertEquals("$o", setOf(Pt(0.0, 0.0), Pt(w, 0.0), Pt(0.0, h), Pt(w, h)), corners.map { Pt(it.x + 0.0, it.y + 0.0) }.toSet())
        }
    }

    @Test
    fun croppedAndTurned() {
        // The right half, then turned left: green (its top) comes to the left.
        val out = rendered(file(quarters(80, 40))) { d, p -> rotated(d.copy(crop = Rect(40.0, 0.0, 40.0, 40.0)), p.width, p.height) }
        assertEquals(40 to 40, out.width to out.height)
        near(Color.GREEN, out.getPixel(5, 20))
        near(Color.WHITE, out.getPixel(35, 20))
    }

    @Test
    fun marksAreDrawnInTheirColour() {
        val pen = Op(DrawTool.Pen, Color.BLACK, 6.0, listOf(Pt(10.0, 10.0), Pt(30.0, 10.0)))
        val box = Op(DrawTool.Box, Color.BLACK, 4.0, listOf(Pt(50.0, 5.0), Pt(70.0, 15.0)))
        val arrow = Op(DrawTool.Arrow, Color.BLACK, 4.0, listOf(Pt(10.0, 30.0), Pt(35.0, 30.0)))
        val out = rendered(file(quarters(80, 40))) { d, _ -> d.copy(ops = listOf(pen, box, arrow)) }
        near(Color.BLACK, out.getPixel(20, 10))
        near(Color.BLACK, out.getPixel(50, 10))
        near(Color.GREEN, out.getPixel(60, 10))
        near(Color.BLACK, out.getPixel(28, 30))
    }

    @Test
    fun aBlurLeavesSquaresOfWhatWasThereMarksIncluded() {
        // Stripes a pixel wide, as thin as text: under the blur nothing of them is left but their grey.
        val stripes = Bitmap.createBitmap(120, 120, Bitmap.Config.ARGB_8888)
        for (x in 0 until 120) for (y in 0 until 120) stripes.setPixel(x, y, if (x % 2 == 0) Color.BLACK else Color.WHITE)
        val blur = Op(DrawTool.Blur, 0, 10.0, listOf(Pt(20.0, 20.0), Pt(100.0, 100.0)))
        val out = rendered(file(stripes)) { d, _ -> d.copy(ops = listOf(blur)) }
        val row = (40 until 80).map { Color.red(out.getPixel(it, 60)) }
        assertTrue("$row", row.max() - row.min() < 20 && row.all { it in 90..165 })
        near(Color.BLACK, out.getPixel(10, 10))
        // A line drawn before it is hidden too.
        val pen = Op(DrawTool.Pen, Color.RED, 20.0, listOf(Pt(20.0, 60.0), Pt(100.0, 60.0)))
        val over = rendered(file(stripes)) { d, _ -> d.copy(ops = listOf(pen, blur)) }
        val at = over.getPixel(60, 60)
        assertTrue(Integer.toHexString(at), Color.red(at) > Color.green(at) + 40)
    }

    @Test
    fun aBiggerPictureIsSavedAtMostAtTheMost() {
        val f = file(quarters(MAX_SIDE + 400, 60))
        val p = loadPicture(f)!!
        assertEquals(2, p.sample)
        assertEquals(MAX_SIDE + 400, p.width)
        val out = rendered(f)
        assertEquals(MAX_SIDE, out.width)
        near(Color.RED, out.getPixel(100, 5))
        near(Color.WHITE, out.getPixel(MAX_SIDE - 100, out.height - 5))
        // A part of it that's small enough keeps every pixel.
        val part = rendered(f) { d, _ -> d.copy(crop = Rect(2148.0, 0.0, 200.0, 60.0)) }
        assertEquals(200 to 60, part.width to part.height)
        near(Color.RED, part.getPixel(20, 10))
        near(Color.GREEN, part.getPixel(180, 10))
    }

    @Test
    fun whatIsNoPictureLoadsNone() {
        assertNull(loadPicture(dir.newFile().apply { writeText("not a picture") }))
        assertNull(loadPicture(File(dir.root, "gone")))
        assertNotNull(loadPicture(file(quarters(1, 1))))
    }
}
