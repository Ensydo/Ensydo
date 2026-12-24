package com.ensydo.nativeapp.reading

import android.app.ActivityManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.os.Process
import androidx.core.graphics.createBitmap
import com.ensydo.nativeapp.picture.PicturePaint.Companion.toMatrix
import com.ensydo.nativeapp.picture.PictureSource
import com.googlecode.tesseract.android.TessBaseAPI
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.time.Duration.Companion.minutes
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch

/** Reads the words in pictures. One caller at a time, off the main thread. */
interface PictureText {
    /** Loads what it needs (some 100 MB of memory, until [close]); false where this phone can't. */
    fun start(): Boolean

    /** The words in [picture], which it recycles; null when that took too long. [start] first. */
    suspend fun read(picture: Bitmap): String?

    /** Gives the memory back. */
    fun close()

    companion object {
        /** The longest side a picture is read at (the web's `OCR_MAX_SIDE`): more costs time and memory, not much text. */
        const val MAX_SIDE = 2600

        /** [file]'s picture as it's read: upright, on white paper (see-through parts aren't black), at most [MAX_SIDE]; null when this phone can't show it. */
        fun picture(file: File): Bitmap? {
            val from = PictureSource.decode(file) { w, h -> PictureSource.sample(w, h, MAX_SIDE, MAX_SIDE) } ?: return null
            try {
                val scale = min(1f, MAX_SIDE.toFloat() / max(from.width, from.height))
                val to = createBitmap((from.width * scale).roundToInt().coerceAtLeast(1), (from.height * scale).roundToInt().coerceAtLeast(1))
                Canvas(to).apply {
                    drawColor(Color.WHITE)
                    scale(scale, scale)
                    drawBitmap(from.bitmap, from.toPicture.toMatrix(), Paint(Paint.FILTER_BITMAP_FLAG))
                }
                return to
            } finally {
                from.bitmap.recycle()
            }
        }
    }
}

/**
 * Tesseract inside the app (docs/decisions/native-app-reads-pictures-with-tesseract.md), English and
 * German with the word data the web ships: nothing leaves the phone and nothing is downloaded.
 */
// @feature:attachments.text-search
class Tesseract(private val context: Context) : PictureText {
    private var api: TessBaseAPI? = null
    private var broken = false

    override fun start(): Boolean {
        if (api != null) return true
        if (broken || context.getSystemService(ActivityManager::class.java)?.isLowRamDevice == true) return false
        api = try {
            val data = wordData()
            val made = TessBaseAPI()
            if (made.init(data.path, "eng+deu", TessBaseAPI.OEM_LSTM_ONLY)) {
                // Tells ink from paper by what's around it (Sauvola): by one limit for the whole picture,
                // the default, a photo with a shadow across it has no words at all.
                made.setVariable("thresholding_method", "2")
                made
            } else {
                null.also { made.recycle() }
            }
        } catch (_: IOException) {
            // No room for the word data now: a later start of the app tries again.
            null
        } catch (_: LinkageError) {
            // No library for this processor.
            null
        }
        broken = api == null
        return !broken
    }

    override suspend fun read(picture: Bitmap): String? = coroutineScope {
        ensureActive()
        val tess = checkNotNull(api) { "not started" }
        val late = AtomicBoolean()
        // Ends the reading when it takes too long, and when nobody waits for it any more.
        val limit = launch {
            try {
                delay(LIMIT)
                late.set(true)
            } finally {
                tess.stop()
            }
        }
        val before = Process.getThreadPriority(Process.myTid())
        Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
        try {
            tess.setImage(picture)
            // A stop until here is forgotten by the call below.
            ensureActive()
            // Only this call can be stopped; the plain text below is then there already.
            tess.getHOCRText(0)
            if (late.get()) null else tess.getUTF8Text().orEmpty()
        } finally {
            tess.clear()
            Process.setThreadPriority(before)
            picture.recycle()
            limit.cancel()
        }
    }

    override fun close() {
        api?.recycle()
        api = null
    }

    /** The word data as files, which Tesseract wants: copied out of the app once per version of it (its folder's name in the assets). */
    private fun wordData(): File {
        val version = context.assets.list(ASSETS)?.singleOrNull() ?: throw IOException("no word data")
        val all = File(context.noBackupFilesDir, ASSETS)
        val dir = File(all, version)
        if (dir.isDirectory) return dir
        all.deleteRecursively()
        val part = File(all, "$version.part")
        val to = File(part, "tessdata")
        if (!to.mkdirs()) throw IOException("no folder for the word data")
        for (name in context.assets.list("$ASSETS/$version").orEmpty()) {
            context.assets.open("$ASSETS/$version/$name").use { from -> File(to, name).outputStream().use(from::copyTo) }
        }
        // Whole or not there.
        if (!part.renameTo(dir)) throw IOException("the word data can't be kept")
        return dir
    }

    private companion object {
        const val ASSETS = "ocr"

        /** The web's `TIMEOUT_MS`. */
        val LIMIT = 2.minutes
    }
}
