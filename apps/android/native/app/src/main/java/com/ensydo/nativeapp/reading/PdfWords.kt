package com.ensydo.nativeapp.reading

import android.graphics.pdf.PdfRenderer
import android.graphics.pdf.PdfRendererPreV
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.ext.SdkExtensions
import androidx.annotation.RequiresApi
import androidx.annotation.RequiresExtension
import java.io.File

/**
 * A PDF's text layer, read by the platform: Android 15's PdfRenderer, or the same from an updated
 * Android 12 to 14. Older phones have none, and leave PDFs to the user's other devices.
 */
internal object PdfWords {
    /** A page with less text than this is a scan or a picture (the web's `SCANNED_BELOW`). */
    private const val SCANNED_BELOW = 20

    /** What reads a PDF on this phone, or null. */
    fun reader(): ((File) -> FileTexts.Words)? = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM -> ::platform
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && SdkExtensions.getExtensionVersion(Build.VERSION_CODES.S) >= 13 -> ::updated
        else -> null
    }

    @RequiresApi(Build.VERSION_CODES.VANILLA_ICE_CREAM)
    private fun platform(file: File): FileTexts.Words = opened(file) { fd ->
        PdfRenderer(fd).use { r -> join(r.pageCount) { n -> r.openPage(n).use { p -> p.textContents.joinToString("\n") { it.text } } } }
    }

    @RequiresExtension(extension = Build.VERSION_CODES.S, version = 13)
    private fun updated(file: File): FileTexts.Words = opened(file) { fd ->
        PdfRendererPreV(fd).use { r -> join(r.pageCount) { n -> r.openPage(n).use { p -> p.textContents.joinToString("\n") { it.text } } } }
    }

    private fun opened(file: File, read: (ParcelFileDescriptor) -> FileTexts.Words): FileTexts.Words =
        ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use(read)

    /**
     * The [pages]' text, page after page, until there's [FileTexts.ENOUGH]. Pages with next to none are
     * left out, for OCR on another device: without any, the PDF is read as a [FileTexts.Words.whole].
     */
    internal fun join(pages: Int, text: (Int) -> String): FileTexts.Words {
        val all = StringBuilder()
        var whole = true
        var n = 0
        while (n < pages && all.length < FileTexts.ENOUGH) {
            val page = text(n++).trim()
            if (page.count { !it.isWhitespace() } < SCANNED_BELOW) {
                whole = false
                continue
            }
            if (all.isNotEmpty()) all.append("\n\n")
            all.append(page)
        }
        return FileTexts.Words(all.toString(), whole)
    }
}
