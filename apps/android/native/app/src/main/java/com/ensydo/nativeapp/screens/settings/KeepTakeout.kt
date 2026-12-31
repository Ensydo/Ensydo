package com.ensydo.nativeapp.screens.settings

import android.content.ContentResolver
import android.net.Uri
import android.os.ParcelFileDescriptor
import com.ensydo.nativeapp.core.BigZip
import com.ensydo.nativeapp.core.rust
import java.io.Closeable
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.io.InputStream
import java.nio.channels.FileChannel
import org.json.JSONArray
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.ZipFileEntry
import uniffi.ensydo_core_uniffi.isKeepNote

/** A file picked to read any part of: its [name] and how to open it (blocking: off the main thread). */
class PickedPlaces(val name: String, val open: () -> FileChannel)

/** The words the notes' lists and pictures get, in the user's language. */
data class KeepWords(val list: String, val archive: String, val picture: String)

/**
 * Google Keep's notes from a Google Takeout (keep-takeout.ts): the zip, or several when Google
 * split it, or the notes' JSON files taken out of it. The core reads the notes; this finds them by
 * their content (Takeout translates its folders) and opens their pictures, so it holds the zips
 * open until it's [close]d.
 */
class KeepTakeout private constructor(
    private val files: List<FileText>,
    private val places: Map<String, Place>,
    private val zips: List<BigZip>,
    /** The names of the picked files that couldn't be read. */
    val unread: List<String>,
) : Closeable {
    private class Place(val zip: BigZip, val entry: ZipFileEntry)

    /** What the core's `import_keep` reader and `keep` event take. */
    fun input(words: KeepWords): JSONObject = JSONObject()
        .put("files", JSONArray(files.map { JSONObject().put("name", it.name).put("text", it.text) }))
        .put("entries", JSONArray(places.map { (name, p) -> JSONObject().put("name", name).put("size", p.entry.size.coerceAtMost(Long.MAX_VALUE.toULong()).toLong()) }))
        .put("words", JSONObject().put("list", words.list).put("archive", words.archive).put("picture", words.picture))
        .put("maxFileBytes", MAX_FILE)

    /** The picture at [entry]; an [IOException] when it can't be read. */
    fun open(entry: String): InputStream = places[entry]?.let { it.zip.open(it.entry) } ?: throw IOException("not in the zip")

    override fun close() = zips.forEach { runCatching { it.close() } }

    companion object {
        /** The largest note file that is read, and the most text of them in all (the kernel's `MAX_NOTE_FILE`, `MAX_FILES`). */
        const val MAX_NOTE = 2L * 1024 * 1024
        const val MAX_NOTES = 64L * 1024 * 1024

        /** The most that is unpacked in all to look for notes: a small zip can claim any number of JSON files. */
        const val MAX_UNPACKED = 512L * 1024 * 1024

        /** The largest picture or file taken: what a phone without a server keeps. A server says its own limit when it goes up. */
        const val MAX_FILE = 100L * 1024 * 1024

        /** Reads the [picked] files. Blocking. */
        fun read(picked: List<PickedPlaces>, maxUnpacked: Long = MAX_UNPACKED): KeepTakeout {
            val files = mutableListOf<FileText>()
            val places = LinkedHashMap<String, Place>()
            val zips = mutableListOf<BigZip>()
            val unread = mutableListOf<String>()
            var notes = 0L
            var unpacked = 0L
            /** Whether it was a note, and there was still room for it. */
            fun take(name: String, text: String, size: Long): Boolean {
                if (notes + size > MAX_NOTES || !rust { isKeepNote(text) }) return false
                notes += size
                files += FileText(name, text)
                return true
            }
            fun read(f: PickedPlaces) {
                try {
                    val channel = f.open()
                    if (!isZip(channel)) {
                        val size = channel.size()
                        val text = channel.use { if (isJson(f.name) && size <= MAX_NOTE) text(it, size) else null }
                        if (text == null || !take(f.name, text, size)) unread += f.name
                        return
                    }
                    val zip = BigZip(channel).also { zips += it }
                    for (entry in zip.files()) {
                        val size = entry.size.toLong()
                        // What's read of the zip counts too: a small note can claim gigabytes of packed bytes.
                        val cost = size + entry.packed.toLong()
                        if (isJson(entry.name) && size in 0..MAX_NOTE && cost in 0..maxUnpacked - unpacked) {
                            unpacked += cost
                            val text = zip.read(entry, MAX_NOTE)?.toString(Charsets.UTF_8)
                            // Another product's file is none of the import's; a note past the limit is named by the core.
                            if (text != null && (take(entry.name, text, size) || !rust { isKeepNote(text) })) continue
                        }
                        places.putIfAbsent(entry.name, Place(zip, entry))
                    }
                } catch (_: IOException) {
                    unread += f.name
                } catch (_: SecurityException) {
                    // The app it was picked from takes it back.
                    unread += f.name
                }
            }
            try {
                picked.forEach(::read)
            } catch (e: Throwable) {
                zips.forEach { runCatching { it.close() } }
                throw e
            }
            return KeepTakeout(files, places, zips, unread)
        }

        private fun isJson(name: String) = name.endsWith(".json", ignoreCase = true)

        private fun isZip(file: FileChannel): Boolean {
            val head = java.nio.ByteBuffer.allocate(2)
            return file.read(head, 0) == 2 && head[0] == 0x50.toByte() && head[1] == 0x4b.toByte()
        }

        private fun text(file: FileChannel, size: Long): String {
            val bytes = java.nio.ByteBuffer.allocate(size.toInt())
            while (bytes.hasRemaining()) if (file.read(bytes, bytes.position().toLong()) < 0) throw IOException("the file ended early")
            return String(bytes.array(), Charsets.UTF_8)
        }

        /** [uris] as files of [resolver], named when they're opened; one that only streams is copied into [cache] first. */
        fun picked(resolver: ContentResolver, uris: List<Uri>, cache: File): () -> List<PickedPlaces> = {
            uris.map { uri -> PickedPlaces(FileImportFiles.nameOf(resolver, uri)) { channel(resolver, uri, cache) } }
        }

        private fun channel(resolver: ContentResolver, uri: Uri, cache: File): FileChannel {
            val file = resolver.openFileDescriptor(uri, "r") ?: throw IOException("gone")
            val input = ParcelFileDescriptor.AutoCloseInputStream(file)
            if (file.statSize >= 0) return input.channel
            val copy = File.createTempFile("keep", ".zip", cache)
            try {
                input.use { from -> copy.outputStream().use { from.copyTo(it) } }
                return FileInputStream(copy).channel
            } finally {
                // Its bytes stay as long as it's open, and nothing is left when the app ends.
                copy.delete()
            }
        }
    }
}
