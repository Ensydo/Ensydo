package com.ensydo.nativeapp.picture

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.ExifInterface
import java.io.File
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

/** What the picture editor saves: the crop, the turn, the marks and the blur, read back from the file. */
// @feature:attachments.edit-picture
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PicturePaintTest {
    @get:Rule
    val dir = TemporaryFolder()

    private val quarters = listOf(Color.RED, Color.GREEN, Color.BLUE, Color.YELLOW)

    /** 200×100, its quarters red, green, blue and yellow. */
    private fun picture(name: String = "in.png", format: Bitmap.CompressFormat = Bitmap.CompressFormat.PNG): File {
        val b = Bitmap.createBitmap(200, 100, Bitmap.Config.ARGB_8888)
        for (y in 0 until 100) for (x in 0 until 200) b.setPixel(x, y, quarters[(if (x < 100) 0 else 1) + if (y < 50) 0 else 2])
        return write(b, name, format)
    }

    private fun write(b: Bitmap, name: String, format: Bitmap.CompressFormat = Bitmap.CompressFormat.PNG) =
        File(dir.root, name).also { f -> f.outputStream().use { b.compress(format, 95, it) } }

    private fun save(file: File, doc: PictureDoc, type: String = "image/png"): Bitmap {
        val out = File(dir.root, "out")
        assertTrue(PicturePaint.save(file, doc, type, out))
        return BitmapFactory.decodeFile(out.path)
    }

    private fun near(want: Int, got: Int) {
        val off = listOf<(Int) -> Int>(Color::red, Color::green, Color::blue).maxOf { abs(it(want) - it(got)) }
        assertTrue("want ${Integer.toHexString(want)}, got ${Integer.toHexString(got)}", off < 24)
    }

    private fun Bitmap.corners(vararg c: Int) {
        near(c[0], getPixel(5, 5))
        near(c[1], getPixel(width - 6, 5))
        near(c[2], getPixel(5, height - 6))
        near(c[3], getPixel(width - 6, height - 6))
    }

    @Test
    fun turnsAndCrops() {
        val turned = save(picture(), PictureDoc(200, 100).rotated(200, 100))
        assertEquals(100 to 200, turned.width to turned.height)
        // Counter-clockwise: the right side is on top.
        turned.corners(Color.GREEN, Color.YELLOW, Color.RED, Color.BLUE)
        val cropped = save(picture(), PictureDoc(200, 100).copy(crop = Area(110.0, 60.0, 80.0, 30.0)))
        assertEquals(80 to 30, cropped.width to cropped.height)
        cropped.corners(Color.YELLOW, Color.YELLOW, Color.YELLOW, Color.YELLOW)
    }

    @Test
    fun aCameraPhotoTurnedByItsExifIsSavedUpright() {
        val file = picture("in.jpg", Bitmap.CompressFormat.JPEG)
        ExifInterface(file.path).apply { setAttribute(ExifInterface.TAG_ORIENTATION, "${ExifInterface.ORIENTATION_ROTATE_90}"); saveAttributes() }
        val source = PictureSource.decode(file) { w, h -> assertEquals(100 to 200, w to h); 1 }!!
        assertEquals(100 to 200, source.width to source.height)
        val out = save(file, PictureDoc(100, 200), "image/jpeg")
        assertEquals(100 to 200, out.width to out.height)
        out.corners(Color.BLUE, Color.RED, Color.YELLOW, Color.GREEN)
        // Its pixels are upright: nothing turns it again.
        assertTrue(ExifInterface(File(dir.root, "out").path).getAttributeInt(ExifInterface.TAG_ORIENTATION, 0) in 0..1)
    }

    @Test
    fun everyExifOrientationStaysInThePicture() {
        for (o in 1..8) {
            val m = PictureSource.upright(o, 200.0, 100.0)
            val across = o >= 5
            val at = listOf(Pt(0.0, 0.0), Pt(200.0, 100.0)).map(m::at)
            assertEquals("$o", 0.0, at.minOf { it.x }, 0.0)
            assertEquals("$o", 0.0, at.minOf { it.y }, 0.0)
            assertEquals("$o", if (across) 100.0 else 200.0, at.maxOf { it.x }, 0.0)
            assertEquals("$o", if (across) 200.0 else 100.0, at.maxOf { it.y }, 0.0)
        }
    }

    @Test
    fun drawsTheMarksWhereTheyWereMade() {
        val doc = PictureDoc(200, 100).copy(
            marks = listOf(
                Mark(DrawTool.Pen, Color.WHITE, 8.0, listOf(Pt(20.0, 20.0))),
                Mark(DrawTool.Box, Color.BLACK, 4.0, listOf(Pt(120.0, 10.0), Pt(180.0, 40.0))),
                Mark(DrawTool.Arrow, Color.WHITE, 4.0, listOf(Pt(120.0, 75.0), Pt(180.0, 75.0))),
            ),
        )
        val out = save(picture(), doc)
        near(Color.WHITE, out.getPixel(20, 20))
        near(Color.BLACK, out.getPixel(150, 10))
        near(Color.GREEN, out.getPixel(150, 25))
        near(Color.WHITE, out.getPixel(140, 75))
        near(Color.WHITE, out.getPixel(172, 75))
    }

    @Test
    fun blurLeavesNothingOfWhatWasUnderIt() {
        // Stripes a pixel wide, black and white, like small text, with a line drawn over them.
        val b = Bitmap.createBitmap(200, 100, Bitmap.Config.ARGB_8888)
        for (y in 0 until 100) for (x in 0 until 200) b.setPixel(x, y, if (x % 2 == 0) Color.BLACK else Color.WHITE)
        val doc = PictureDoc(200, 100).copy(
            marks = listOf(
                Mark(DrawTool.Pen, Color.RED, 6.0, listOf(Pt(20.0, 50.0), Pt(100.0, 50.0), Pt(180.0, 50.0))),
                Mark(DrawTool.Blur, 0, 12.0, listOf(Pt(40.0, 20.0), Pt(160.0, 80.0))),
            ),
        )
        val out = save(write(b, "in.png"), doc)
        // Grey squares: no two neighbours in a square differ.
        val row = (42 until 158).map { out.getPixel(it, 26) }
        assertTrue(row.zipWithNext().count { (a, c) -> a != c } <= 10)
        row.forEach { near(0xFF808080.toInt(), it) }
        // What was drawn under it is blurred too, and outside it's as it was.
        assertFalse(out.getPixel(100, 50) == Color.RED)
        near(Color.RED, out.getPixel(30, 50))
        near(Color.BLACK, out.getPixel(10, 10))
        near(Color.WHITE, out.getPixel(11, 10))
    }

    @Test
    fun blurHidesTextOnASeeThroughPicture() {
        // Black stripes on nothing, like a signature.
        val b = Bitmap.createBitmap(200, 100, Bitmap.Config.ARGB_8888)
        for (y in 0 until 100) for (x in 0 until 200 step 2) b.setPixel(x, y, Color.BLACK)
        val doc = PictureDoc(200, 100).copy(marks = listOf(Mark(DrawTool.Blur, 0, 12.0, listOf(Pt(40.0, 20.0), Pt(160.0, 80.0)))))
        val file = write(b, "in.png")
        val png = save(file, doc)
        val alphas = (42 until 158).map { Color.alpha(png.getPixel(it, 50)) }
        assertTrue("$alphas", alphas.all { abs(it - 128) < 24 } && alphas.zipWithNext().count { (a, c) -> a != c } <= 10)
        assertEquals(255, Color.alpha(png.getPixel(10, 10)))
        assertEquals(0, Color.alpha(png.getPixel(11, 10)))
        // In a JPEG, the white behind it stays.
        (42 until 158).forEach { near(0xFF808080.toInt(), save(file, doc, "image/jpeg").getPixel(it, 50)) }
    }

    @Test
    fun whatsSeeThroughTurnsWhiteInAJpegAndStaysInAPng() {
        val file = write(Bitmap.createBitmap(200, 100, Bitmap.Config.ARGB_8888), "in.png")
        near(Color.WHITE, save(file, PictureDoc(200, 100), "image/jpeg").getPixel(50, 50))
        assertEquals(0, Color.alpha(save(file, PictureDoc(200, 100)).getPixel(50, 50)))
    }

    @Test
    fun aPictureReadSmallerHasItsMarksAtTheSamePlace() {
        val source = PictureSource.decode(picture()) { _, _ -> 2 }!!
        assertEquals(200 to 100, source.width to source.height)
        assertTrue(source.bitmap.width <= 100)
        assertEquals(Pt(200.0, 100.0), source.toPicture.at(Pt(source.bitmap.width.toDouble(), source.bitmap.height.toDouble())))
    }

    @Test
    fun aFileThatIsNoPictureIsntRead() {
        val file = File(dir.root, "note.png").apply { writeText("not a picture") }
        assertNull(PictureSource.decode(file) { _, _ -> 1 })
        assertFalse(PicturePaint.save(file, PictureDoc(10, 10), "image/png", File(dir.root, "out")))
    }

    @Test
    fun samplesDownToTheScreen() {
        assertEquals(1, PictureSource.sample(1000, 800, 1080, 2340))
        assertEquals(2, PictureSource.sample(4000, 3000, 1080, 2340))
    }
}
