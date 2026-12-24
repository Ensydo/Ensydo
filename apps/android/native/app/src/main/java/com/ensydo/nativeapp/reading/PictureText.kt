package com.ensydo.nativeapp.reading

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.core.graphics.createBitmap
import com.ensydo.nativeapp.picture.PicturePaint.Companion.toMatrix
import com.ensydo.nativeapp.picture.PictureSource
import java.io.File
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Reads the words in pictures. One caller at a time, off the main thread. */
interface PictureText {
    /** Loads what it needs (some 100 MB of memory, until [close]); false where this phone can't. */
    suspend fun start(): Boolean

    /** The words in [picture], which it recycles; null when the reading didn't come to its end: it took too long, or broke. [start] first. */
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
