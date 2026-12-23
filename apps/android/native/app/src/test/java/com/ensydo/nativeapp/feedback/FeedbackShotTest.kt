package com.ensydo.nativeapp.feedback

import android.app.Application
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.ExifInterface
import android.net.Uri
import android.util.Base64
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.picture.Area
import java.io.File
import java.util.Random
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

/** Send feedback's screenshot: the file that goes has what was blacked out as black pixels, and nothing but pixels. */
// @feature:feedback.screenshot-redact
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FeedbackShotTest {
    private val app = ApplicationProvider.getApplicationContext<Application>()
    private val kept get() = File(app.cacheDir, "feedback").list().orEmpty().size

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

    @Test
    fun aLongScreenshotKeepsItsSharpness() {
        val shot = FeedbackShots.pick(app, Uri.fromFile(picture(1080, 12000)))!!
        assertEquals(1080 to 12000, shot.width to shot.height)
        assertEquals(1080, sent(shot).width)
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
