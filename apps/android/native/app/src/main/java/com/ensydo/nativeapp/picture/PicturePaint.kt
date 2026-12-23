package com.ensydo.nativeapp.picture

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RectF
import android.media.ExifInterface
import java.io.File
import java.util.IdentityHashMap
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * A decoded picture: its [bitmap] (sampled down, not turned as its EXIF says) and the matrix that
 * takes it to the picture's own [width]×[height] pixels, which the marks and the crop are in.
 */
class PictureSource(val bitmap: Bitmap, val toPicture: Affine, val width: Int, val height: Int) {
    companion object {
        /** The largest power of two that keeps a [w]×[h] picture at least as big as [maxW]×[maxH] on one side: fitted, it fills the screen. */
        fun sample(w: Int, h: Int, maxW: Int, maxH: Int): Int {
            var s = 1
            while (w / (s * 2) >= max(1, maxW) || h / (s * 2) >= max(1, maxH)) s *= 2
            return s
        }

        /** [file]'s picture with every [sample]th pixel ([sample] is asked with the picture's size); null when it isn't one. Blocking. */
        fun decode(file: File, sample: (width: Int, height: Int) -> Int): PictureSource? {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.path, bounds)
            val w = bounds.outWidth
            val h = bounds.outHeight
            if (w <= 0 || h <= 0) return null
            val exif = runCatching {
                ExifInterface(file.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
            }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
            val upright = upright(exif, w.toDouble(), h.toDouble())
            val across = exif in ExifInterface.ORIENTATION_TRANSPOSE..ExifInterface.ORIENTATION_ROTATE_270
            val (pw, ph) = if (across) h to w else w to h
            val bitmap = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample(pw, ph) }) ?: return null
            // A sampled bitmap's sides are rounded: each its own scale.
            val back = Affine(w.toDouble() / bitmap.width, 0.0, 0.0, h.toDouble() / bitmap.height, 0.0, 0.0)
            return PictureSource(bitmap, upright * back, pw, ph)
        }

        /** The matrix that puts a [w]×[h] file's pixels upright for its EXIF orientation. */
        internal fun upright(exif: Int, w: Double, h: Double): Affine = when (exif) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> Affine(-1.0, 0.0, 0.0, 1.0, w, 0.0)
            ExifInterface.ORIENTATION_ROTATE_180 -> Affine(-1.0, 0.0, 0.0, -1.0, w, h)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> Affine(1.0, 0.0, 0.0, -1.0, 0.0, h)
            ExifInterface.ORIENTATION_TRANSPOSE -> Affine(0.0, 1.0, 1.0, 0.0, 0.0, 0.0)
            ExifInterface.ORIENTATION_ROTATE_90 -> Affine(0.0, 1.0, -1.0, 0.0, h, 0.0)
            ExifInterface.ORIENTATION_TRANSVERSE -> Affine(0.0, -1.0, -1.0, 0.0, h, w)
            ExifInterface.ORIENTATION_ROTATE_270 -> Affine(0.0, -1.0, 1.0, 0.0, 0.0, w)
            else -> Affine.Same
        }
    }
}

/**
 * Draws [source] with its marks, on screen and into the saved file alike (the web's `paintOps`).
 * One per source: it keeps each blur's squares and each line's path, which never change once the
 * mark is made (what's under a mark is what came before it).
 */
class PicturePaint(private val source: PictureSource) {
    private class Squares(val bitmap: Bitmap, val at: RectF)

    private val blurs = IdentityHashMap<Mark, Squares?>()
    private val paths = IdentityHashMap<Mark, Path>()

    private val picture = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)

    /** Takes the place of what's under it: over a see-through picture, blending would leave the text readable. */
    private val squares = Paint().apply {
        isFilterBitmap = false
        xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC)
    }
    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val black = Paint().apply { color = Color.BLACK }
    private val fromFile = source.toPicture.toMatrix()

    /** The picture with [marks], and the one being drawn ([live], not kept); [m] takes the picture's pixels to the [canvas]'s. */
    fun draw(canvas: Canvas, m: Affine, marks: List<Mark>, live: Mark? = null) {
        // See-through squares take the place of the picture's pixels, not of what's behind the picture.
        val own = source.bitmap.hasAlpha() && (live?.tool == DrawTool.Blur || marks.any { it.tool == DrawTool.Blur })
        val saved = if (own) canvas.saveLayer(null, null) else canvas.save()
        canvas.concat(m.toMatrix())
        canvas.drawBitmap(source.bitmap, fromFile, picture)
        marks.forEachIndexed { i, mark -> mark(canvas, mark, kept = true) { marks.subList(0, i) } }
        live?.let { mark(canvas, it, kept = false) { marks } }
        canvas.restoreToCount(saved)
    }

    private fun mark(canvas: Canvas, mark: Mark, kept: Boolean, under: () -> List<Mark>) {
        if (mark.tool == DrawTool.Black) {
            // Still being drawn, what's under it shows through a little.
            canvas.drawRect(rectOf(mark), black.apply { alpha = if (kept) 255 else 204 })
            return
        }
        if (mark.tool == DrawTool.Blur) {
            // (a kept blur of nothing is null, and known)
            val s = if (!kept) blur(mark, under()) else if (mark in blurs) blurs[mark] else blur(mark, under()).also { blurs[mark] = it }
            s?.let { canvas.drawBitmap(it.bitmap, null, it.at, squares) }
            return
        }
        val path = if (kept) paths.getOrPut(mark) { pathOf(mark) } else pathOf(mark)
        line.color = mark.color
        line.strokeWidth = mark.size.toFloat()
        line.style = Paint.Style.STROKE
        canvas.drawPath(path, line)
        if (mark.tool == DrawTool.Arrow) {
            val head = headOf(mark) ?: return
            line.style = Paint.Style.FILL_AND_STROKE
            canvas.drawPath(head, line)
        }
    }

    private fun pathOf(mark: Mark) = Path().apply {
        val a = mark.from
        val b = mark.to
        when (mark.tool) {
            DrawTool.Pen -> {
                val p = mark.pts
                moveTo(a)
                // A tap is a dot.
                if (p.size < 3) lineTo(b.x.toFloat() + 0.01f, b.y.toFloat())
                for (i in 1 until p.size - 1) {
                    val c = p[i]
                    val n = p[i + 1]
                    quadTo(c.x.toFloat(), c.y.toFloat(), ((c.x + n.x) / 2).toFloat(), ((c.y + n.y) / 2).toFloat())
                }
                if (p.size >= 3) lineTo(b.x.toFloat(), b.y.toFloat())
            }
            DrawTool.Box -> addRect(rectOf(mark), Path.Direction.CW)
            DrawTool.Arrow -> {
                val len = (b - a).length()
                if (len < 1) return@apply
                val head = headLength(mark, len)
                val ang = atan2(b.y - a.y, b.x - a.x)
                moveTo(a)
                lineTo((b.x - cos(ang) * head * 0.8).toFloat(), (b.y - sin(ang) * head * 0.8).toFloat())
            }
            DrawTool.Blur, DrawTool.Black -> Unit
        }
    }

    private fun headOf(mark: Mark): Path? {
        val b = mark.to
        val len = (b - mark.from).length()
        if (len < 1) return null
        val head = headLength(mark, len)
        val ang = atan2(b.y - mark.from.y, b.x - mark.from.x)
        return Path().apply {
            moveTo(b)
            for (side in intArrayOf(1, -1)) {
                val t = ang + PI - side * 0.45
                lineTo((b.x + cos(t) * head).toFloat(), (b.y + sin(t) * head).toFloat())
            }
            close()
        }
    }

    private fun headLength(mark: Mark, length: Double) = min(length * 0.6, mark.size * 4 + 8)

    private fun Path.moveTo(p: Pt) = moveTo(p.x.toFloat(), p.y.toFloat())

    private fun rectOf(m: Mark) = RectF(
        min(m.from.x, m.to.x).toFloat(),
        min(m.from.y, m.to.y).toFloat(),
        max(m.from.x, m.to.x).toFloat(),
        max(m.from.y, m.to.y).toFloat(),
    )

    /**
     * Blur: what's [under] the box in big squares (a real blur can be undone by software), each the
     * average of its pixels, so thin text turns into grey squares rather than vanishing: drawn at a
     * few pixels a square, then halved until it's one. Null when it's off the picture.
     */
    private fun blur(mark: Mark, under: List<Mark>): Squares? {
        val at = rectOf(mark)
        if (!at.intersect(0f, 0f, source.width.toFloat(), source.height.toFloat()) || at.width() < 2 || at.height() < 2) return null
        val cell = max(MIN_CELL, mark.size)
        val cols = max(1, (at.width() / cell).roundToInt())
        val rows = max(1, (at.height() / cell).roundToInt())
        var per = CELL_PIXELS
        while (per > 2 && cols.toLong() * per * rows * per > MAX_BLUR_PIXELS) per /= 2
        var b = Bitmap.createBitmap(cols * per, rows * per, Bitmap.Config.ARGB_8888)
        val sx = b.width / at.width().toDouble()
        val sy = b.height / at.height().toDouble()
        draw(Canvas(b), Affine(sx, 0.0, 0.0, sy, -at.left * sx, -at.top * sy), under)
        while (per > 1) {
            per /= 2
            val half = Bitmap.createScaledBitmap(b, cols * per, rows * per, true)
            if (half !== b) b.recycle()
            b = half
        }
        return Squares(b, at)
    }

    companion object {
        /** A blur's square at least (picture px). */
        private const val MIN_CELL = 8.0

        /** How many pixels of a square are averaged, across. */
        private const val CELL_PIXELS = 16
        private const val MAX_BLUR_PIXELS = 400_000L

        /** The JPEG quality, as the web's. */
        private const val QUALITY = 92

        fun Affine.toMatrix() = Matrix().also {
            it.setValues(floatArrayOf(a.toFloat(), c.toFloat(), e.toFloat(), b.toFloat(), d.toFloat(), f.toFloat(), 0f, 0f, 1f))
        }

        /**
         * Writes [file]'s picture as [doc] has it to [out], at full size (at most
         * [PictureFormat.MAX_SIDE]), as [type]; false when it couldn't be. Without the memory for
         * every pixel, with every second one. Blocking.
         */
        fun save(file: File, doc: PictureDoc, type: String, out: File): Boolean {
            var sample = 1
            while (sample <= 8) {
                try {
                    // (Without the memory, the decoder may also just give nothing.)
                    save(file, doc, type, out, sample)?.let { return it }
                } catch (_: OutOfMemoryError) {
                }
                sample *= 2
            }
            return false
        }

        /** Null when the picture couldn't be read. */
        private fun save(file: File, doc: PictureDoc, type: String, out: File, sample: Int): Boolean? {
            val source = PictureSource.decode(file) { _, _ -> sample } ?: return null
            val size = PictureFormat.size(doc.crop)
            // Not more pixels than were read.
            val width = max(1, size.width / sample)
            val height = max(1, size.height / sample)
            val s = size.scale / sample
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            val png = type == "image/png"
            // A JPEG has no transparency: what's see-through turns white, not black.
            if (!png) bitmap.eraseColor(Color.WHITE)
            val m = Affine.scaled(s, -doc.crop.x * s, -doc.crop.y * s) * turned(doc.turns, source.width, source.height).matrix
            PicturePaint(source).draw(Canvas(bitmap), m, doc.marks)
            source.bitmap.recycle()
            val format = if (png) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG
            return out.outputStream().use { bitmap.compress(format, QUALITY, it) }.also { bitmap.recycle() }
        }
    }
}
