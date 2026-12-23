package com.ensydo.nativeapp.screens.settings

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.util.zip.ZipInputStream

/** A file picked to import: its [name] and how to open it (blocking: off the main thread). */
class PickedFile(val name: String, val open: () -> InputStream)

/** A file's text as the core's file import takes it (`{"name","text"}`). */
data class FileText(val name: String, val text: String)

/**
 * Turns picked files into the texts the core reads (FileImport.svelte's `read`), off the main
 * thread. Google Tasks (google-tasks.ts `readGoogleTasks`): a Takeout zip (`PK\x03\x04`) gives
 * each of its JSON files (Takeout localises its folders, so the core tells which is Tasks), one
 * over [MAX_JSON] left out, and those past [MAX_JSON_TOTAL] together; anything else is the file
 * itself, up to [MAX_JSON].
 */
object FileImportFiles {
    /** More than any real Tasks.json; a bigger file or zip entry isn't read (the web's `MAX_JSON`). */
    const val MAX_JSON = 64L * 1024 * 1024

    /** What one zip's JSON entries may unpack to together: they're all held at once. */
    const val MAX_JSON_TOTAL = MAX_JSON

    /** A file that can't be opened, or one over [max], is one the core says isn't one (empty), named as picked. */
    fun texts(source: String, files: List<PickedFile>, max: Long = MAX_JSON): List<FileText> = files.flatMap { f ->
        try {
            f.open().use { raw ->
                val input = BufferedInputStream(raw)
                if (source == FileImporter.GOOGLE && isZip(input)) unzipJson(input, f.name) else listOf(FileText(f.name, readUpTo(input, max)?.toString(Charsets.UTF_8.name()).orEmpty()))
            }
        } catch (e: IOException) {
            listOf(FileText(f.name, ""))
        }
    }

    /** [input]'s bytes, or null once it's over [max] of them (the rest isn't read). */
    private fun readUpTo(input: InputStream, max: Long): ByteArrayOutputStream? {
        val bytes = ByteArrayOutputStream()
        val buf = ByteArray(64 * 1024)
        var size = 0L
        while (true) {
            val r = input.read(buf)
            if (r < 0) return bytes
            size += r
            if (size > max) return null
            bytes.write(buf, 0, r)
        }
    }

    private fun isZip(input: BufferedInputStream): Boolean {
        input.mark(4)
        val head = ByteArray(4)
        val n = input.readNBytesCompat(head)
        input.reset()
        return n == 4 && head[0] == 0x50.toByte() && head[1] == 0x4b.toByte() && head[2] == 0x03.toByte() && head[3] == 0x04.toByte()
    }

    private fun InputStream.readNBytesCompat(into: ByteArray): Int {
        var n = 0
        while (n < into.size) {
            val r = read(into, n, into.size - n)
            if (r < 0) break
            n += r
        }
        return n
    }

    /** The zip's JSON entries as files, each named `<zip>/<entry>`; a broken zip is a file that isn't one. */
    fun unzipJson(input: InputStream, zipName: String, max: Long = MAX_JSON, maxTotal: Long = MAX_JSON_TOTAL): List<FileText> {
        val out = mutableListOf<FileText>()
        var left = maxTotal
        try {
            ZipInputStream(input).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    if (entry.isDirectory || !entry.name.endsWith(".json", ignoreCase = true)) continue
                    val bytes = readUpTo(zip, minOf(max, left)) ?: continue
                    left -= bytes.size()
                    out += FileText("$zipName/${entry.name}", bytes.toString(Charsets.UTF_8.name()))
                }
            }
        } catch (e: IOException) {
            // Not a zip after all, or cut off: the core says it isn't one.
            return listOf(FileText(zipName, ""))
        }
        // A zip without JSON in it: a file that isn't one, named as picked.
        return out.ifEmpty { listOf(FileText(zipName, "")) }
    }

    /** A picked document's name, as the system's picker shows it. */
    fun nameOf(resolver: ContentResolver, uri: Uri): String =
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        } ?: uri.lastPathSegment ?: "file"

    /** [uris] as files of [resolver] (named off the main thread when they're opened). */
    fun picked(resolver: ContentResolver, uris: List<Uri>): () -> List<PickedFile> = {
        uris.map { uri -> PickedFile(nameOf(resolver, uri)) { resolver.openInputStream(uri) ?: throw IOException("gone") } }
    }
}
