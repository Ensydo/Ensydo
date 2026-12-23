package com.ensydo.nativeapp.pictures

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapRegionDecoder
import android.graphics.Canvas
import android.graphics.ColorSpace
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.media.ExifInterface
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.IdentityHashMap
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** Decoded pixels and where they lie: [at] takes the bitmap's pixels to the upright original's. */
class Pixels(val bitmap: Bitmap, val at: Mat)

/**
 * A picture being edited: [width]×[height] is the original, turned as its EXIF says; [levels] hold
 * its pixels, each half the one before, so it's smooth at any size and a blur averages quickly.
 * A picture bigger than [MAX_SIDE] is decoded smaller by [sample] here; saving reads the original again.
 */
class Picture(val width: Int, val height: Int, val sample: Int, private val levels: List<Pixels>) {
    /** Draws the picture; [m] takes the original's pixels to the canvas's. */
    fun draw(canvas: Canvas, m: Mat) {
        // The smallest that still has at least the canvas's detail.
        val p = levels.lastOrNull { (m * it.at).scale <= 1 } ?: levels.first()
        canvas.drawBitmap(p.bitmap, (m * p.at).android(), smooth)
    }

    private val smooth = Paint(Paint.FILTER_BITMAP_FLAG)
}

/** [file]'s picture, ready to edit; null when it can't be decoded. Blocking: off the main thread. */
fun loadPicture(file: File): Picture? {
    val (raw, w, h) = boundsOf(file) ?: return null
    var sample = 1
    while (max(w, h) / sample > MAX_SIDE) sample *= 2
    // Little memory left: at half the size, or a quarter.
    repeat(3) {
        try {
            val first = BitmapFactory.decodeFile(file.path, options(sample)) ?: return null
            return Picture(raw.width, raw.height, sample, levels(first, raw.upright, w, h))
        } catch (_: OutOfMemoryError) {
            sample *= 2
        }
    }
    return null
}

/** The file's own [upright] matrix (its EXIF orientation) and the upright picture's size. */
private class Upright(val upright: Mat, val width: Int, val height: Int)

private fun boundsOf(file: File): Triple<Upright, Int, Int>? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    val w = bounds.outWidth
    val h = bounds.outHeight
    if (w <= 0 || h <= 0) return null
    val o = runCatching { ExifInterface(file.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1) }.getOrDefault(1)
    val sideways = o in 5..8
    return Triple(Upright(upright(o, w, h), if (sideways) h else w, if (sideways) w else h), w, h)
}

/** The stored [w]×[h] pixels → upright, for the EXIF orientation [o] (1 to 8). */
internal fun upright(o: Int, w: Int, h: Int): Mat {
    val x = w.toDouble()
    val y = h.toDouble()
    return when (o) {
        2 -> Mat(-1.0, 0.0, 0.0, 1.0, x, 0.0)
        3 -> Mat(-1.0, 0.0, 0.0, -1.0, x, y)
        4 -> Mat(1.0, 0.0, 0.0, -1.0, 0.0, y)
        5 -> Mat(0.0, 1.0, 1.0, 0.0, 0.0, 0.0)
        6 -> Mat(0.0, 1.0, -1.0, 0.0, y, 0.0)
        7 -> Mat(0.0, -1.0, -1.0, 0.0, y, x)
        8 -> Mat(0.0, -1.0, 1.0, 0.0, 0.0, x)
        else -> Mat.Identity
    }
}

private fun options(sample: Int) = BitmapFactory.Options().apply {
    inSampleSize = sample
    // What's drawn and saved is sRGB; a phone's wide-colour photo is converted here, not clipped later.
    inPreferredColorSpace = ColorSpace.get(ColorSpace.Named.SRGB)
}

/** [first] and its halves down to a few pixels; [w]×[h] are the stored pixels it was decoded from. */
private fun levels(first: Bitmap, upright: Mat, w: Int, h: Int): List<Pixels> {
    val all = mutableListOf<Pixels>()
    var b = first
    while (true) {
        all += Pixels(b, upright * Mat(w.toDouble() / b.width, 0.0, 0.0, h.toDouble() / b.height, 0.0, 0.0))
        if (max(b.width, b.height) <= SMALLEST) return all
        b = half(b)
    }
}

private fun half(b: Bitmap) = Bitmap.createScaledBitmap(b, (b.width + 1) / 2, (b.height + 1) / 2, true)

/** Draws the marks on [picture], on the screen and into the saved picture alike. Not thread-safe. */
class MarkPainter(private val picture: Picture) {
    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val hard = Paint().apply { isFilterBitmap = false }

    /** Each blur's squares: what's under a mark never changes once it's drawn, so they don't either. */
    private val blurs = IdentityHashMap<Op, Bitmap>()

    /** Draws [ops], then [live] (the one being drawn); [m] takes the original's pixels to the canvas's. */
    fun draw(canvas: Canvas, ops: List<Op>, live: Op?, m: Mat) {
        ops.forEachIndexed { i, op ->
            mark(canvas, op, m) { blurs.getOrPut(op) { blurred(it, ops.subList(0, i)) } }
        }
        if (live != null) mark(canvas, live, m) { blurred(it, ops) }
    }

    private fun mark(canvas: Canvas, op: Op, m: Mat, blurred: (Squares) -> Bitmap) {
        canvas.save()
        canvas.concat(m.android())
        line.color = op.color
        line.strokeWidth = op.size.toFloat()
        line.style = Paint.Style.STROKE
        val a = op.from
        val b = op.to
        when (op.tool) {
            DrawTool.Pen -> canvas.drawPath(pen(op.pts), line)
            DrawTool.Box -> canvas.drawRect(box(a, b), line)
            DrawTool.Arrow -> arrow(canvas, op)
            DrawTool.Blur -> squares(op, picture.width, picture.height)?.let { s ->
                val at = RectF(s.x.toFloat(), s.y.toFloat(), (s.x + s.w).toFloat(), (s.y + s.h).toFloat())
                canvas.drawBitmap(blurred(s), null, at, hard)
            }
        }
        canvas.restore()
    }

    /** A smooth line through [p]: curves between the points' middles. */
    private fun pen(p: List<Pt>) = Path().apply {
        val a = p.first()
        val b = p.last()
        moveTo(a.x.toFloat(), a.y.toFloat())
        // A dot: a line of no length may draw nothing.
        if (p.size < 3) lineTo((b.x + 0.01).toFloat(), b.y.toFloat())
        for (i in 1 until p.size - 1) {
            quadTo(p[i].x.toFloat(), p[i].y.toFloat(), ((p[i].x + p[i + 1].x) / 2).toFloat(), ((p[i].y + p[i + 1].y) / 2).toFloat())
        }
        if (p.size >= 3) lineTo(b.x.toFloat(), b.y.toFloat())
    }

    private fun arrow(canvas: Canvas, op: Op) {
        val a = op.from
        val b = op.to
        val len = hypot(b.x - a.x, b.y - a.y)
        if (len < 1) return
        val head = min(len * 0.6, op.size * 4 + 8)
        val angle = atan2(b.y - a.y, b.x - a.x)
        canvas.drawLine(a.x.toFloat(), a.y.toFloat(), (b.x - cos(angle) * head * 0.8).toFloat(), (b.y - sin(angle) * head * 0.8).toFloat(), line)
        val tip = Path().apply {
            moveTo(b.x.toFloat(), b.y.toFloat())
            for (side in listOf(1, -1)) {
                val t = angle + Math.PI - side * 0.45
                lineTo((b.x + cos(t) * head).toFloat(), (b.y + sin(t) * head).toFloat())
            }
            close()
        }
        line.style = Paint.Style.FILL_AND_STROKE
        canvas.drawPath(tip, line)
    }

    /**
     * What's under a blur so far, one pixel for each of its squares [s]: drawn small, then averaged,
     * so thin text turns into grey squares rather than vanishing. A real blur can be undone by software.
     */
    private fun blurred(s: Squares, before: List<Op>): Bitmap {
        val small = Bitmap.createBitmap(s.cols * 4, s.rows * 4, Bitmap.Config.ARGB_8888)
        val m = Mat(small.width / s.w, 0.0, 0.0, small.height / s.h, -s.x * small.width / s.w, -s.y * small.height / s.h)
        val canvas = Canvas(small)
        picture.draw(canvas, m)
        draw(canvas, before, null, m)
        return half(half(small))
    }
}

private fun box(a: Pt, b: Pt) =
    RectF(min(a.x, b.x).toFloat(), min(a.y, b.y).toFloat(), max(a.x, b.x).toFloat(), max(a.y, b.y).toFloat())

internal fun Mat.android() = Matrix().also {
    it.setValues(floatArrayOf(a.toFloat(), c.toFloat(), e.toFloat(), b.toFloat(), d.toFloat(), f.toFloat(), 0f, 0f, 1f))
}

/**
 * The edited picture at full size (at most [MAX_SIDE]) as [type] ([output]'s), from [file], which
 * [picture] was loaded from. Throws when there isn't the memory. Blocking: off the main thread.
 */
fun renderPicture(picture: Picture, file: File, doc: Doc, type: String): ByteArray {
    val c = doc.crop
    val size = outputSize(c)
    val m = Mat(size.scale, 0.0, 0.0, size.scale, -c.x * size.scale, -c.y * size.scale) * work(doc.turns, picture.width, picture.height).r
    val out = Bitmap.createBitmap(size.width, size.height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(out)
    val sharp = if (picture.sample > 1) sharper(picture, file, doc, size) else null
    if (sharp == null) picture.draw(canvas, m) else canvas.drawBitmap(sharp.bitmap, (m * sharp.at).android(), Paint(Paint.FILTER_BITMAP_FLAG))
    sharp?.bitmap?.recycle()
    MarkPainter(picture).draw(canvas, doc.ops, null, m)
    val bytes = ByteArrayOutputStream()
    val format = if (type == "image/png") Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG
    check(out.compress(format, JPEG_QUALITY, bytes)) { "encoding the picture" }
    out.recycle()
    return bytes.toByteArray()
}

/** The crop's pixels from the original, sharper than [picture]'s; null when they wouldn't be, or can't be read or held. */
private fun sharper(picture: Picture, file: File, doc: Doc, size: OutputSize): Pixels? {
    val (stored, w, h) = boundsOf(file) ?: return null
    val part = storedPart(doc, picture, stored.upright, w, h) ?: return null
    var sample = 1
    while (max(part.width(), part.height()) / (sample * 2) >= max(size.width, size.height)) sample *= 2
    while (part.width().toLong() * part.height() / (sample.toLong() * sample) > MOST_PIXELS) sample *= 2
    while (sample < picture.sample) {
        try {
            @Suppress("DEPRECATION") // The one without the flag is Android 12's.
            val decoder = BitmapRegionDecoder.newInstance(file.path, false) ?: return null
            val b = try {
                decoder.decodeRegion(part, options(sample))
            } finally {
                decoder.recycle()
            } ?: return null
            val at = Mat(part.width().toDouble() / b.width, 0.0, 0.0, part.height().toDouble() / b.height, part.left.toDouble(), part.top.toDouble())
            return Pixels(b, stored.upright * at)
        } catch (_: OutOfMemoryError) {
            sample *= 2
        } catch (_: java.io.IOException) {
            return null
        }
    }
    return null
}

/** The part of the stored [w]×[h] pixels that the crop of [doc] shows, with a pixel around it. */
internal fun storedPart(doc: Doc, picture: Picture, upright: Mat, w: Int, h: Int): android.graphics.Rect? {
    val back = (work(doc.turns, picture.width, picture.height).r * upright).inverse()
    val c = doc.crop
    val a = back(Pt(c.x, c.y))
    val b = back(Pt(c.x + c.w, c.y + c.h))
    val part = android.graphics.Rect(
        (floor(min(a.x, b.x)).toInt() - 1).coerceIn(0, w),
        (floor(min(a.y, b.y)).toInt() - 1).coerceIn(0, h),
        (ceil(max(a.x, b.x)).toInt() + 1).coerceIn(0, w),
        (ceil(max(a.y, b.y)).toInt() + 1).coerceIn(0, h),
    )
    return part.takeIf { abs(it.width()) > 0 && abs(it.height()) > 0 }
}

/** The last of a [Picture]'s levels: its long side at most this. */
private const val SMALLEST = 16

/** The most pixels read again for a saved picture (128 MB). */
private const val MOST_PIXELS = 32L * 1024 * 1024

/** The web's 0.92. */
private const val JPEG_QUALITY = 92
