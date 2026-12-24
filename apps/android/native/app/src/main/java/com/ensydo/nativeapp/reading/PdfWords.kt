package com.ensydo.nativeapp.reading

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.graphics.pdf.PdfRendererPreV
import android.graphics.pdf.RenderParams
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.ext.SdkExtensions
import androidx.annotation.RequiresApi
import androidx.annotation.RequiresExtension
import androidx.core.graphics.createBitmap
import java.io.File
import kotlin.math.max
import kotlin.math.roundToInt

/** Reads a PDF's text layer; with [PictureText], its scanned pages too. */
fun interface PdfReader {
    suspend fun words(file: File, scans: PictureText?): FileTexts.Words
}

/**
 * A PDF's text layer, read by the platform: Android 15's PdfRenderer, or the same from an updated
 * Android 12 to 14. Older phones have none, and leave PDFs to the user's other devices.
 */
internal object PdfWords {
    /** A page with less text than this is a scan or a picture (the web's `SCANNED_BELOW`). */
    private const val SCANNED_BELOW = 20

    /** Scanned pages of one PDF read, at most (the web's `OCR_PAGES`): each takes seconds. */
    internal const val SCANS = 10

    /** What reads a PDF on this phone, or null. */
    fun reader(): PdfReader? = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM -> PdfReader(::platform)
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && SdkExtensions.getExtensionVersion(Build.VERSION_CODES.S) >= 13 -> PdfReader(::updated)
        else -> null
    }

    @RequiresApi(Build.VERSION_CODES.VANILLA_ICE_CREAM)
    private suspend fun platform(file: File, scans: PictureText?): FileTexts.Words = opened(file) { fd ->
        PdfRenderer(fd).use { r ->
            val scan: Scan? = scans?.let { s ->
                { n -> s.read(r.openPage(n).use { p -> drawn(p.width, p.height) { b, m -> p.render(b, null, m, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY) } }) }
            }
            join(r.pageCount, scan) { n -> r.openPage(n).use { p -> p.textContents.joinToString("\n") { it.text } } }
        }
    }

    @RequiresExtension(extension = Build.VERSION_CODES.S, version = 13)
    private suspend fun updated(file: File, scans: PictureText?): FileTexts.Words = opened(file) { fd ->
        PdfRendererPreV(fd).use { r ->
            val scan: Scan? = scans?.let { s ->
                { n ->
                    val how = RenderParams.Builder(RenderParams.RENDER_MODE_FOR_DISPLAY).build()
                    s.read(r.openPage(n).use { p -> drawn(p.width, p.height) { b, m -> p.render(b, null, m, how) } })
                }
            }
            join(r.pageCount, scan) { n -> r.openPage(n).use { p -> p.textContents.joinToString("\n") { it.text } } }
        }
    }

    private inline fun opened(file: File, read: (ParcelFileDescriptor) -> FileTexts.Words): FileTexts.Words =
        ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use(read)

    /** A page of [w]×[h] points on white paper, as large as a picture is read at. */
    private inline fun drawn(w: Int, h: Int, draw: (Bitmap, Matrix) -> Unit): Bitmap {
        val scale = PictureText.MAX_SIDE.toFloat() / max(1, max(w, h))
        val page = createBitmap((w * scale).roundToInt().coerceAtLeast(1), (h * scale).roundToInt().coerceAtLeast(1))
        page.eraseColor(Color.WHITE)
        draw(page, Matrix().apply { setScale(scale, scale) })
        return page
    }

    /**
     * The [pages]' text in their order, up to [FileTexts.ENOUGH]. The pages' own text comes first; those
     * with next to none are then read by [scan] while there's room, the first [SCANS] of them. A
     * [FileTexts.Words.whole] has no such page left out: neither for want of [scan] nor because one took too long.
     */
    internal suspend fun join(pages: Int, scan: Scan?, text: (Int) -> String): FileTexts.Words {
        val found = sortedMapOf<Int, String>()
        val scanned = mutableListOf<Int>()
        var room = FileTexts.ENOUGH
        fun keep(n: Int, words: String) {
            if (words.isEmpty()) return
            found[n] = words
            room -= words.encodeToByteArray().size + GAP.length
        }
        var n = 0
        while (n < pages && room > 0) {
            val own = text(n).trim()
            // The little a scanned page has of its own (a stamp, a page number) is likely in its picture too.
            if (own.count { !it.isWhitespace() } < SCANNED_BELOW) scanned += n else keep(n, own)
            n++
        }
        var whole = scan != null || scanned.isEmpty()
        if (scan != null) {
            for (page in scanned.take(SCANS)) {
                if (room <= 0) break
                val read = scan(page)
                if (read == null) {
                    whole = false
                    break
                }
                // No more than fits: the core cuts the end, which may be another page's own text.
                keep(page, startOf(read.trim(), room))
            }
        }
        return FileTexts.Words(found.values.joinToString(GAP), whole)
    }

    /** The start of [text] that takes at most [bytes] in UTF-8. */
    private fun startOf(text: String, bytes: Int): String {
        val all = text.encodeToByteArray()
        // A character cut in half at the end goes.
        return if (all.size <= bytes) text else String(all, 0, bytes, Charsets.UTF_8).trimEnd('\uFFFD')
    }

    private const val GAP = "\n\n"
}

/** A page's words from its picture; null when that took too long. */
internal typealias Scan = suspend (page: Int) -> String?
