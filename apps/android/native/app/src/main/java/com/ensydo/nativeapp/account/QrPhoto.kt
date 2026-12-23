package com.ensydo.nativeapp.account

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.core.content.FileProvider
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.io.File

/**
 * A QR code read from a photo the camera app took (account.unlock-other-device): Settings' "Scan"
 * hands the system camera a file of the cache's `scan/` (the FileProvider's, a one-off write
 * grant), so the app needs no camera permission (declaring one would stop Take a photo, which
 * uses the same camera app without it). ZXing's reader (Apache-2.0, no Play services) finds the
 * code; the photo holds the link's secret, so it's deleted from the app's storage as soon as it's
 * read, and any left from a run that ended in between goes at a later start ([sweep]). Some camera
 * apps also keep their own copy (in the gallery, maybe a cloud backup): the app can't delete that,
 * so Settings says so after a scan. Off the main thread.
 */
object QrPhoto {
    private const val DIR = "scan"

    /** The longest side the photo is decoded at: a screen's code stays readable, the memory small. */
    private const val MAX_SIDE = 1600

    private fun dir(context: Context) = File(context.cacheDir, DIR)

    /** A new, empty file for the camera app to write the photo into, and its content: URI. */
    fun target(context: Context): Uri = FileProvider.getUriForFile(context, "${context.packageName}.files", newFile(context))

    /** The photo's file, new and empty (what an earlier scan left goes). */
    fun newFile(context: Context): File {
        val dir = dir(context).apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }
        return File(dir, "code.jpg").apply { createNewFile() }
    }

    /**
     * The text of the QR code in the photo taken, or null (none, no photo, or a picture it
     * couldn't read: out of memory, a file it doesn't know); the photo is gone from the app's
     * storage after. (A camera app may keep a copy of its own: Settings says so.)
     */
    fun read(context: Context): String? {
        val file = File(dir(context), "code.jpg")
        return try {
            if (file.length() == 0L) null else decode(file)
        } catch (_: Exception) {
            null
        } catch (_: OutOfMemoryError) {
            null
        } finally {
            sweep(context)
        }
    }

    /**
     * Deletes what a scan left: everything, or at the app's start only what's older than
     * [olderThan] (a photo taken just before Android restarted the app is still to be read by
     * its result).
     */
    fun sweep(context: Context, olderThan: Long = Long.MAX_VALUE) {
        dir(context).listFiles { f -> f.lastModified() < olderThan }?.forEach { it.delete() }
    }

    /** How long a photo waits for its result at a start before it goes: the camera app was left meanwhile. */
    const val KEEP_MS = 10 * 60 * 1000L

    private fun decode(file: File): String? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        val side = maxOf(bounds.outWidth, bounds.outHeight)
        if (side <= 0) return null
        var sample = 1
        while (side / sample > MAX_SIDE) sample *= 2
        val bitmap = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
        return try {
            text(bitmap)
        } finally {
            bitmap.recycle()
        }
    }

    /** The QR code's text in [bitmap], or null. */
    fun text(bitmap: Bitmap): String? {
        val pixels = IntArray(bitmap.width * bitmap.height)
        bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        val source = RGBLuminanceSource(bitmap.width, bitmap.height, pixels)
        val hints = mapOf(
            DecodeHintType.TRY_HARDER to true,
            DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),
        )
        return try {
            QRCodeReader().decode(BinaryBitmap(HybridBinarizer(source)), hints).text
        } catch (_: ReaderException) {
            null
        } catch (_: RuntimeException) {
            // A picture ZXing trips over: no code read, not a crash.
            null
        }
    }
}
