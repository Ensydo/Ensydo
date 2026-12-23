package com.ensydo.nativeapp.account

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import androidx.test.core.app.ApplicationProvider
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The new device's QR code read from the camera app's photo, and the photo gone once read. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class QrPhotoTest {
    private val link = "https://tasks.example.org/link#AAAAAAAAAAAAAAAAAAAAAA.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.cccccccccccccccccccccc"

    /** A photo-sized picture with the code in its middle, dark on white as the new device shows it. */
    private fun photo(text: String): Bitmap {
        val code = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 600, 600)
        val bitmap = Bitmap.createBitmap(1200, 900, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.rgb(120, 120, 120))
        for (y in 0 until 600) for (x in 0 until 600) {
            bitmap.setPixel(300 + x, 150 + y, if (code[x, y]) Color.BLACK else Color.WHITE)
        }
        return bitmap
    }

    // @feature:account.unlock-other-device
    @Test
    fun readsTheCodeInAPhoto() {
        assertEquals(link, QrPhoto.text(photo(link)))
        val blank = Bitmap.createBitmap(400, 300, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        assertNull(QrPhoto.text(blank))
    }

    /** A camera's full-size photo, [side] wide, with the code [code] px wide in it. */
    private fun bigPhoto(side: Int, code: Int): Bitmap {
        val matrix = QRCodeWriter().encode(link, BarcodeFormat.QR_CODE, code, code)
        val pixels = IntArray(code * code) { i -> if (matrix[i % code, i / code]) Color.BLACK else Color.WHITE }
        val small = Bitmap.createBitmap(pixels, code, code, Bitmap.Config.ARGB_8888)
        val big = Bitmap.createBitmap(side, side * 3 / 4, Bitmap.Config.ARGB_8888)
        big.eraseColor(Color.rgb(120, 120, 120))
        Canvas(big).drawBitmap(small, (side - code) / 2f, (side * 3 / 4 - code) / 2f, null)
        small.recycle()
        return big
    }

    // @feature:account.unlock-other-device
    @Test
    fun aFullSizePhotoIsReadScaledDown() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val file = QrPhoto.newFile(context)
        val photo = bigPhoto(4000, 640)
        file.outputStream().use { photo.compress(Bitmap.CompressFormat.JPEG, 92, it) }
        photo.recycle()
        assertEquals(link, QrPhoto.read(context))
        assertFalse(file.exists())
    }

    // @feature:account.unlock-other-device
    @Test
    fun aStartKeepsAPhotoJustTakenForItsResult() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val file = QrPhoto.newFile(context)
        val now = System.currentTimeMillis()
        QrPhoto.sweep(context, now - QrPhoto.KEEP_MS)
        assertTrue(file.exists())
        file.setLastModified(now - QrPhoto.KEEP_MS - 1000)
        QrPhoto.sweep(context, now - QrPhoto.KEEP_MS)
        assertFalse(file.exists())
    }

    // @feature:account.unlock-other-device
    @Test
    fun aFileThatIsNoPictureIsNoCode() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        QrPhoto.newFile(context).writeText("not a picture")
        assertNull(QrPhoto.read(context))
    }

    // @feature:account.unlock-other-device
    @Test
    fun thePhotoIsGoneOnceRead() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val file = QrPhoto.newFile(context)
        file.outputStream().use { photo(link).compress(Bitmap.CompressFormat.JPEG, 92, it) }
        assertEquals(link, QrPhoto.read(context))
        assertFalse(file.exists())
        // No photo (the camera app was left): nothing, and nothing left behind.
        QrPhoto.newFile(context)
        assertNull(QrPhoto.read(context))
        assertFalse(file.exists())
    }
}

