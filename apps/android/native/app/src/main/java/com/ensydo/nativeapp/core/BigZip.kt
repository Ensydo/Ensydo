package com.ensydo.nativeapp.core

import java.io.Closeable
import java.io.IOException
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.util.zip.Inflater
import java.util.zip.InflaterInputStream
import uniffi.ensydo_core_uniffi.ZipFileEntry
import uniffi.ensydo_core_uniffi.ZipPlace
import uniffi.ensydo_core_uniffi.zipDataPlace
import uniffi.ensydo_core_uniffi.zipFiles
import uniffi.ensydo_core_uniffi.zipHeadPlace
import uniffi.ensydo_core_uniffi.zipListPlace
import uniffi.ensydo_core_uniffi.zipTail

/**
 * Someone's zip of any size, read by its list of contents (the web's `zip-entries.ts`): only that
 * list and the files asked for are read, so a Takeout of many gigabytes costs no more than what's
 * needed of it. The core reads and checks the numbers (`takeout.rs`), this the bytes. The zip is
 * untrusted: a file is unpacked up to the size it says, and a name is only a name.
 * Blocking: off the main thread.
 */
class BigZip(private val file: FileChannel) : Closeable {
    private val size = file.size()

    /** Its files, also those that can't be unpacked (`readable`); throws an [IOException] when it isn't a zip. */
    fun files(): List<ZipFileEntry> {
        val list = rust { zipListPlace(bytes(rust { zipTail(size.toULong()) }), size.toULong()) } ?: throw IOException("not a zip")
        return rust { zipFiles(bytes(list), size.toULong()) } ?: throw IOException("a broken zip")
    }

    /** [entry]'s bytes, as many as it says and never more; an [IOException] while reading when it holds others. */
    fun open(entry: ZipFileEntry): InputStream {
        val head = rust { zipHeadPlace(entry, size.toULong()) } ?: throw IOException("a broken zip")
        val place = rust { zipDataPlace(entry, bytes(head), size.toULong()) } ?: throw IOException("a broken zip")
        val packed = Part(place.from.toLong(), place.length.toLong())
        if (!entry.deflated) return packed
        val inflater = Inflater(true)
        return object : InflaterInputStream(packed, inflater, 64 * 1024) {
            private var left = entry.size.toLong()

            override fun read(b: ByteArray, off: Int, len: Int): Int {
                val n = super.read(b, off, len)
                if (n > 0) left -= n
                if (left < 0 || (n < 0 && left > 0)) throw IOException("a broken zip")
                return n
            }

            override fun close() {
                super.close()
                // (Its own only ends one it made itself.)
                inflater.end()
            }
        }
    }

    /** [entry]'s bytes when they're at most [max]; null when it's bigger or can't be read. */
    fun read(entry: ZipFileEntry, max: Long): ByteArray? = if (!entry.readable || entry.size > max.toULong()) null else try {
        open(entry).use { it.readBytes() }.takeIf { it.size.toULong() == entry.size }
    } catch (_: IOException) {
        null
    }

    private fun bytes(place: ZipPlace): ByteArray {
        val out = ByteBuffer.allocate(place.length.toInt())
        while (out.hasRemaining()) if (file.read(out, place.from.toLong() + out.position()) < 0) throw IOException("the file ended early")
        return out.array()
    }

    /** [left] bytes of the file from [at] on. */
    private inner class Part(private var at: Long, private var left: Long) : InputStream() {
        override fun read(): Int = ByteArray(1).let { if (read(it, 0, 1) < 0) -1 else it[0].toInt() and 0xff }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (len == 0) return 0
            if (left <= 0) return -1
            val n = file.read(ByteBuffer.wrap(b, off, minOf(len.toLong(), left).toInt()), at)
            if (n < 0) throw IOException("the file ended early")
            at += n
            left -= n
            return n
        }
    }

    override fun close() = file.close()
}
