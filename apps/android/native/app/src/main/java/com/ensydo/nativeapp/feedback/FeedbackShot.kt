package com.ensydo.nativeapp.feedback

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.net.Uri
import android.util.Base64
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import com.ensydo.nativeapp.picture.Area
import com.ensydo.nativeapp.screens.settings.AvatarPicture
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Send feedback's screenshot before it goes (the web's feedback-screenshot.ts): [source], the
 * picture as picked (never sent as it is), its [boxes] to black out in its [width]×[height]
 * pixels, and [sent], the copy that goes, of the media [type]. Both are files in the cache.
 * One the app took itself is greyed out as [source], and [taken]; its text readable is kept in
 * memory only ([FeedbackShots.readable]) and is what goes with [showText]. Until its first Done
 * there's no [sent], and nothing can go.
 */
@Immutable
data class FeedbackShot(val source: String, val sent: String, val type: String, val width: Int, val height: Int, val boxes: List<Area> = emptyList(), val taken: Boolean = false, val showText: Boolean = false) {
    /** The copy that goes, as base64. Blocking; throws when its file is gone. */
    fun data(): String = Base64.encodeToString(File(sent).readBytes(), Base64.NO_WRAP)

    companion object {
        val Saver: Saver<FeedbackShot?, Any> = listSaver(
            save = { s -> if (s == null) emptyList() else listOf(s.source, s.sent, s.type, s.width, s.height, s.boxes.toDoubles(), s.taken, s.showText) },
            restore = { l ->
                if (l.isEmpty()) null else FeedbackShot(l[0] as String, l[1] as String, l[2] as String, l[3] as Int, l[4] as Int, (l[5] as DoubleArray).toAreas(), l[6] as Boolean, l[7] as Boolean)
            },
        )
    }
}

fun List<Area>.toDoubles(): DoubleArray = flatMap { listOf(it.x, it.y, it.w, it.h) }.toDoubleArray()

fun DoubleArray.toAreas(): List<Area> = toList().chunked(4) { (x, y, w, h) -> Area(x, y, w, h) }

/** Makes and drops [FeedbackShot]s. Blocking: off the main thread. */
object FeedbackShots {
    /** The server's `FEEDBACK_SCREENSHOT_BYTES`. */
    const val MAX_BYTES = 2 * 1024 * 1024

    /** The most pixels it's kept at, for the phone's memory: a phone's own screenshot, a long scrolled one too, stays as sharp as it is. */
    private const val MAX_PIXELS = 16_000_000L

    /** How old one is before a start drops it: an app Android restarted still has its form. */
    const val KEEP_MS = 24 * 60 * 60_000L

    private fun dir(context: Context) = File(context.cacheDir, "feedback")

    /** Drops every copy older than [olderThan]. */
    fun sweep(context: Context, olderThan: Long = Long.MAX_VALUE) {
        dir(context).listFiles { f -> f.lastModified() < olderThan }?.forEach { it.delete() }
        readable.keys.removeAll { !File(it).exists() }
    }

    fun drop(shot: FeedbackShot) {
        readable.remove(shot.source)
        File(shot.source).delete()
        File(shot.sent).delete()
    }

    /** What was taken with its text readable, as PNGs by their greyed-out [FeedbackShot.source]: never in a file, so it's gone with the app. */
    private val readable = ConcurrentHashMap<String, ByteArray>()

    /** [shot] with its text readable; null when it was picked, or the app started again since. */
    fun readable(shot: FeedbackShot): ByteArray? = readable[shot.source]

    /** The [view] the app took: greyed out, nothing to send yet ([blackOut] makes that). */
    // @feature:feedback.screenshot-take
    fun take(context: Context, view: ViewShot): FeedbackShot? = orNull {
        val source = File(dir(context).apply { mkdirs() }, "${UUID.randomUUID()}.png")
        val shown = ByteArrayOutputStream().also { view.shown.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        source.outputStream().use { view.greyed.compress(Bitmap.CompressFormat.PNG, 100, it) }
        readable[source.path] = shown
        FeedbackShot(source.path, "", "", view.greyed.width, view.greyed.height, taken = true)
    }

    /** The picture at [uri], its pixels only (no place, no camera), or null when it can't be read. */
    fun pick(context: Context, uri: Uri): FeedbackShot? = orNull {
        val picture = AvatarPicture.decode(context.contentResolver, uri) { w, h ->
            var n = 1
            while (w.toLong() * h / (n * n) > MAX_PIXELS) n *= 2
            n
        } ?: return@orNull null
        val dir = dir(context).apply { mkdirs() }
        val source = File(dir, "${UUID.randomUUID()}.png")
        source.outputStream().use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) }
        write(picture, source, emptyList()).also { if (it == null) source.delete() }
    }

    /**
     * [shot] with [boxes] blacked out instead of what was, its text readable with [showText]; null
     * when it couldn't be made. [shot]'s own copy stays, until the form has this one.
     */
    fun blackOut(shot: FeedbackShot, boxes: List<Area>, showText: Boolean = false): FeedbackShot? = orNull {
        val source = File(shot.source)
        val options = BitmapFactory.Options().apply { inMutable = true }
        val picture = (if (showText) readable(shot)?.let { BitmapFactory.decodeByteArray(it, 0, it.size, options) } else BitmapFactory.decodeFile(source.path, options))
            ?: return@orNull null
        val canvas = Canvas(picture)
        // (No anti-aliasing, whole pixels: no edge that shows what's under it.)
        val black = Paint().apply { color = Color.BLACK }
        for (b in boxes) canvas.drawRect(floor(b.x).toFloat(), floor(b.y).toFloat(), ceil(b.x + b.w).toFloat(), ceil(b.y + b.h).toFloat(), black)
        write(picture, source, boxes)?.copy(taken = shot.taken, showText = showText)
    }

    private fun write(picture: Bitmap, source: File, boxes: List<Area>): FeedbackShot? {
        val (bytes, type) = encode(picture) ?: return null
        val sent = File(source.parentFile, "${UUID.randomUUID()}.sent").apply { writeBytes(bytes) }
        return FeedbackShot(source.path, sent.path, type, picture.width, picture.height, boxes)
    }

    /** A PNG (sharp text) when it fits [limit], else a JPEG, smaller until it does (the web's steps). */
    internal fun encode(picture: Bitmap, limit: Int = MAX_BYTES): Pair<ByteArray, String>? {
        val png = ByteArrayOutputStream().also { picture.compress(Bitmap.CompressFormat.PNG, 100, it) }
        if (png.size() <= limit) return png.toByteArray() to "image/png"
        var scale = 1.0
        var quality = 85
        while (true) {
            val small = Bitmap.createBitmap(max(1, (picture.width * scale).roundToInt()), max(1, (picture.height * scale).roundToInt()), Bitmap.Config.ARGB_8888)
            // A JPEG has no transparency: what's see-through turns white.
            small.eraseColor(Color.WHITE)
            Canvas(small).drawBitmap(picture, null, android.graphics.Rect(0, 0, small.width, small.height), Paint(Paint.FILTER_BITMAP_FLAG))
            val jpeg = ByteArrayOutputStream().also { small.compress(Bitmap.CompressFormat.JPEG, quality, it) }
            val width = small.width
            small.recycle()
            if (jpeg.size() <= limit) return jpeg.toByteArray() to "image/jpeg"
            if (width < 200) return null
            quality = max(40, quality - 15)
            scale *= 0.8
        }
    }

    private fun <T> orNull(make: () -> T?): T? = try {
        make()
    } catch (_: Exception) {
        null
    } catch (_: OutOfMemoryError) {
        null
    }
}
