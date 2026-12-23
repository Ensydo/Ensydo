package com.ensydo.nativeapp.feedback

import android.app.Application
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.media.ExifInterface
import android.net.Uri
import android.os.Looper
import android.util.Base64
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.picture.Area
import com.ensydo.nativeapp.picture.DrawTool
import com.ensydo.nativeapp.picture.PictureEdit
import com.ensydo.nativeapp.picture.PicturePaint
import com.ensydo.nativeapp.picture.PictureSource
import com.ensydo.nativeapp.picture.Pt
import com.ensydo.nativeapp.screens.settings.AvatarPicture
import java.io.File
import java.util.Random
import kotlin.math.abs
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.GraphicsMode

/** Send feedback's screenshot: the file that goes has what was blacked out as black pixels, and nothing but pixels. */
// @feature:feedback.screenshot-redact
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FeedbackShotTest {
    private val app = ApplicationProvider.getApplicationContext<Application>()
    private val kept get() = File(app.cacheDir, "feedback").list().orEmpty().size

    /**
     * [PictureEdit] is Compose state: telling Compose it changed waits in the main looper. Robolectric
     * throws the looper's queue away after a test, and then no later test in this process hears of a
     * state change any more, so its pictures miss whatever a change brings.
     */
    @After
    fun composeHearsOfTheLastChange() = shadowOf(Looper.getMainLooper()).idle()

    private fun picture(w: Int = 200, h: Int = 100, format: Bitmap.CompressFormat = Bitmap.CompressFormat.PNG): File {
        val b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
        return File(app.filesDir, "picked").also { f -> f.outputStream().use { b.compress(format, 95, it) } }
    }

    private fun sent(shot: FeedbackShot): Bitmap = Base64.decode(shot.data(), Base64.DEFAULT).let { BitmapFactory.decodeByteArray(it, 0, it.size) }

    @Test
    fun blackedOutPartsAreBlackInWhatGoesAndCanBeTakenBack() {
        val shot = FeedbackShots.pick(app, Uri.fromFile(picture()))!!
        assertEquals(Color.RED, sent(shot).getPixel(50, 50))
        val black = FeedbackShots.blackOut(shot, listOf(Area(20.4, 20.4, 60.2, 40.2)))!!
        val b = sent(black)
        assertEquals(200 to 100, b.width to b.height)
        // Whole pixels, outward: the ones the edge only touches too.
        for ((x, y) in listOf(20 to 20, 50 to 40, 80 to 60)) assertEquals(Color.BLACK, b.getPixel(x, y))
        for ((x, y) in listOf(19 to 40, 81 to 40, 50 to 19, 50 to 61)) assertEquals(Color.RED, b.getPixel(x, y))
        // The form drops the copy before once it has this one: turning the phone in between loses neither.
        assertTrue(File(shot.sent).exists())
        assertEquals(3, kept)
        val none = FeedbackShots.blackOut(black, emptyList())!!
        assertEquals(Color.RED, sent(none).getPixel(50, 40))
        // The draft's event carries it.
        val json = FeedbackDraft("Hi", "en", null, null, none).event(7, "https://app.ensydo.com", "", true).getJSONObject("screenshot")
        assertEquals("image/png", json.getString("type"))
        assertEquals(none.data(), json.getString("data"))
        FeedbackShots.drop(none)
        assertEquals(2, kept)
        FeedbackShots.sweep(app)
        assertEquals(0, kept)
    }

    @Test
    fun aPhotoIsTurnedUprightAndLosesWhereItWasTaken() {
        val photo = picture(format = Bitmap.CompressFormat.JPEG)
        ExifInterface(photo.path).apply {
            setAttribute(ExifInterface.TAG_ORIENTATION, "6")
            setAttribute(ExifInterface.TAG_GPS_LATITUDE, "48/1,8/1,0/1")
            setAttribute(ExifInterface.TAG_MAKE, "Ensyphone")
            saveAttributes()
        }
        assertTrue(String(photo.readBytes(), Charsets.ISO_8859_1).contains("Ensyphone"))
        val shot = FeedbackShots.pick(app, Uri.fromFile(photo))!!
        assertEquals(100 to 200, shot.width to shot.height)
        for (f in listOf(shot.source, shot.sent)) assertFalse(String(File(f).readBytes(), Charsets.ISO_8859_1).contains("Ensyphone"))
    }

    /** The upright picture's colour at [x],[y] of [w]×[h]: tiles, each its own colour, and something private (magenta) up on the right. */
    private fun scene(x: Int, y: Int, w: Int, h: Int): Int = when {
        x in w * 6 / 10 until w * 9 / 10 && y in h / 10 until h * 3 / 10 -> Color.MAGENTA
        else -> Color.rgb(40 + 30 * (x * 6 / w), 60 + 25 * (y * 6 / h), 60)
    }

    private fun private(c: Int) = Color.red(c) > 200 && Color.blue(c) > 200 && Color.green(c) < 80

    /**
     * A photo that's [w]×[h] upright, stored turned as EXIF [orientation] says, is picked, what's
     * private is covered by a finger where the editor shows it, and the file that goes is compared
     * with the upright picture. With [noise] a PNG of it can't be small.
     * The media type that went, how wide it's kept, and whether what went is smaller still.
     */
    private fun coverWhatShows(orientation: Int, w: Int, h: Int, noise: Int = 0): String {
        val across = orientation != ExifInterface.ORIENTATION_ROTATE_180
        val sw = if (across) h else w
        val sh = if (across) w else h
        val random = Random(1)
        val row = IntArray(sw)
        val stored = Bitmap.createBitmap(sw, sh, Bitmap.Config.ARGB_8888)
        for (y in 0 until sh) {
            for (x in 0 until sw) {
                val c = when (orientation) {
                    ExifInterface.ORIENTATION_ROTATE_90 -> scene(w - 1 - y, x, w, h)
                    ExifInterface.ORIENTATION_ROTATE_270 -> scene(y, h - 1 - x, w, h)
                    else -> scene(w - 1 - x, h - 1 - y, w, h)
                }
                val n = if (noise == 0) 0 else random.nextInt(noise)
                row[x] = if (private(c)) c else Color.rgb(Color.red(c) + n, Color.green(c) + n, Color.blue(c) + n)
            }
            stored.setPixels(row, 0, sw, 0, y, sw, 1)
        }
        val photo = File(app.filesDir, "photo").also { f -> f.outputStream().use { stored.compress(Bitmap.CompressFormat.JPEG, 95, it) } }
        ExifInterface(photo.path).apply { setAttribute(ExifInterface.TAG_ORIENTATION, "$orientation"); saveAttributes() }
        // Android 8's way of turning it, which decodes with BitmapFactory.
        val old = AvatarPicture.oriented(stored, orientation)
        assertEquals(w to h, old.width to old.height)
        assertEquals(Color.MAGENTA, old.getPixel(w * 3 / 4, h / 5))
        old.recycle()
        stored.recycle()

        val shot = FeedbackShots.pick(app, Uri.fromFile(photo))!!
        val edit = PictureEdit(shot.width, shot.height).apply { canvas(1000.0, 1600.0, 2.0); draw(DrawTool.Black) }
        val screen = Bitmap.createBitmap(1000, 1600, Bitmap.Config.ARGB_8888)
        val source = PictureSource.decode(File(shot.source)) { _, _ -> 1 }!!
        PicturePaint(source).draw(Canvas(screen), edit.toScreen(), emptyList())
        source.bitmap.recycle()
        val seen = (0 until 1600).flatMap { y -> (0 until 1000).filter { x -> private(screen.getPixel(x, y)) }.map { it to y } }
        screen.recycle()
        val from = Pt(seen.minOf { it.first } - 4.0, seen.minOf { it.second } - 4.0)
        val to = Pt(seen.maxOf { it.first } + 5.0, seen.maxOf { it.second } + 5.0)
        edit.down(1, from)
        edit.move(1, to)
        edit.up(1)
        assertEquals(1, edit.blackedOut.size)
        val covered = FeedbackShots.blackOut(shot, edit.blackedOut)!!
        val gone = sent(covered)

        assertEquals(w > h, gone.width > gone.height)
        val line = IntArray(gone.width)
        for (y in 0 until gone.height) {
            gone.getPixels(line, 0, gone.width, 0, y, gone.width, 1)
            assertFalse("what's private shows ($orientation)", line.any(::private))
        }
        // The middle of each of 24×24 squares: black where it was private, else what the photo has there.
        for (i in 0 until 24) for (j in 0 until 24) {
            val was = scene(w * (2 * i + 1) / 48, h * (2 * j + 1) / 48, w, h)
            val x = gone.width * (2 * i + 1) / 48
            val y = gone.height * (2 * j + 1) / 48
            val off = listOf(Color::red, Color::green, Color::blue).maxOf { part ->
                val near = (-3..3).flatMap { dy -> (-3..3).map { dx -> part(gone.getPixel(x + dx, y + dy)) } }.average()
                abs(near - if (private(was)) 0.0 else part(was) + noise / 2.0)
            }
            assertTrue("orientation $orientation, square $i,$j is off by $off", off < 14)
        }
        return "${covered.type} ${shot.width} ${gone.width < shot.width}".also {
            gone.recycle()
            FeedbackShots.sweep(app)
            photo.delete()
        }
    }

    @Test
    fun aTurnedPhotoIsBlackedOutWhereItShowed() {
        for (o in listOf(ExifInterface.ORIENTATION_ROTATE_90, ExifInterface.ORIENTATION_ROTATE_180, ExifInterface.ORIENTATION_ROTATE_270)) {
            assertEquals("image/png 480 false", coverWhatShows(o, 480, 720))
        }
    }

    @Test
    fun aTurnedPhotoThatIsShrunkIsBlackedOutWhereItShowed() {
        // Over the pixels it's kept at: read at half its size.
        assertEquals("image/jpeg 2100 false", coverWhatShows(ExifInterface.ORIENTATION_ROTATE_90, 4200, 5600, noise = 60))
        // Over the server's bytes: a smaller JPEG goes.
        assertEquals("image/jpeg 3000 true", coverWhatShows(ExifInterface.ORIENTATION_ROTATE_270, 3000, 4000, noise = 60))
    }

    @Test
    fun aLongScreenshotKeepsItsSharpness() {
        val shot = FeedbackShots.pick(app, Uri.fromFile(picture(1080, 12000)))!!
        assertEquals(1080 to 12000, shot.width to shot.height)
        val gone = sent(shot)
        assertEquals(1080, gone.width)
        gone.recycle()
    }

    @Test
    fun aPictureTooBigForTheServerGoesSmaller() {
        // Noise, so a PNG can't make it small.
        val noise = Random(1)
        val b = Bitmap.createBitmap(300, 400, Bitmap.Config.ARGB_8888)
        b.setPixels(IntArray(300 * 400) { noise.nextInt() or 0xFF000000.toInt() }, 0, 300, 0, 0, 300, 400)
        val (bytes, type) = FeedbackShots.encode(b, 60_000)!!
        assertEquals("image/jpeg", type)
        assertTrue("${bytes.size}", bytes.size <= 60_000)
        assertEquals("image/png", FeedbackShots.encode(b)!!.second)
        // Never one the server refuses.
        assertNull(FeedbackShots.encode(b, 100))
    }

    @Test
    fun whatIsNoPictureIsNoneAndOldOnesAreSweptAtTheStart() {
        val text = File(app.filesDir, "text").apply { writeText("hello") }
        assertNull(FeedbackShots.pick(app, Uri.fromFile(text)))
        assertEquals(0, kept)
        val shot = FeedbackShots.pick(app, Uri.fromFile(picture()))!!
        FeedbackShots.sweep(app, System.currentTimeMillis() - FeedbackShots.KEEP_MS)
        assertEquals(2, kept)
        File(shot.source).setLastModified(1)
        FeedbackShots.sweep(app, System.currentTimeMillis() - FeedbackShots.KEEP_MS)
        assertEquals(1, kept)
        // Its picture gone, nothing can be blacked out, and the copy that goes stays as it is.
        assertNull(FeedbackShots.blackOut(shot, listOf(Area(0.0, 0.0, 10.0, 10.0))))
        assertArrayEquals(File(shot.sent).readBytes(), Base64.decode(shot.data(), Base64.DEFAULT))
        FeedbackShots.sweep(app)
        assertEquals(0, kept)
    }
}
