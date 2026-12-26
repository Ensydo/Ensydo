package com.ensydo.nativeapp.backup

import java.io.File
import java.io.FilterOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.io.RandomAccessFile
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipException
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream

/**
 * A backup's zip container, the shell's half (crates/ensydo-core/src/features/account/backup.rs:
 * the core writes and checks what goes in, the platform's zip library carries it):
 * `backup.json`, then `records.msgpack`, then each attachment's sealed file as
 * `files/<space>/<id>/<item>`, each stored, never compressed, as the web's `writeBackup` writes
 * them (packages/kernel/src/shell/backup.ts). No logic about what the
 * entries hold: that's the core's (`writeBackup`, `openBackup`, `restoreBackup`), which parses
 * and caps them again. Blocking: off the main thread.
 *
 * Reading is strict, as the web's `readBackup`: the central directory must end the file (no
 * comment, nothing after it, nothing before the first entry, no zip64), its first entry is the
 * manifest and its second the records, every entry is stored and under its cap, and an entry
 * taken out must match its CRC. Entries other
 * than those and the attachments (`files/` and three UUIDs) are skipped.
 */
object BackupZip {
    const val MANIFEST = "backup.json"
    const val RECORDS = "records.msgpack"

    /**
     * The kernel's caps on what an entry may hold (`MAX_MANIFEST_BYTES`, `MAX_RECORDS_BYTES`,
     * `MAX_FILE_ENTRY_BYTES` for every other entry), so a file that isn't a backup can't fill the
     * disk before the core reads it.
     */
    internal const val MAX_MANIFEST_BYTES = 1024L * 1024
    internal const val MAX_RECORDS_BYTES = 2L * 1024 * 1024 * 1024
    internal const val MAX_FILE_ENTRY_BYTES = 1024L * 1024 * 1024

    /** Why a file isn't a backup this app reads (the web's `BackupFormatError`). */
    class NotABackup(message: String) : IOException(message)

    /**
     * An attachment in a backup: its zip entry `files/<space>/<id>/<item>`. [file]: this device's
     * copy the core named (`<id>.kept`, or a profile without a server's `<id>.local`), when it lists one.
     */
    data class FileEntry(val space: String, val id: String, val item: String, val file: String = "") {
        val name get() = "$FILES$space/$id/$item"
    }

    /** [write] was told to stop ([write]'s `stopped`): the zip is unfinished. */
    class Stopped : IOException("stopped")

    /** What [write] wrote: the zip's size in bytes, and the attachments in it and left out (gone before they were zipped). */
    data class Written(val bytes: Long, val files: Int, val missing: Int)

    /**
     * Zips [manifest], [records] and the attachments [files] (each entry with its sealed file)
     * into [out], stored, at [time] (ms). An attachment's file that's gone or can't be read by
     * now is left out and counted (the web's `missing`). [stopped] is asked between pieces: once
     * it's true, [Stopped] is thrown and the zip is left unfinished (the caller deletes it).
     * [progress] hears how many bytes are written, after each piece.
     */
    fun write(
        out: OutputStream,
        manifest: File,
        records: File,
        time: Long,
        files: List<Pair<FileEntry, File>> = emptyList(),
        stopped: () -> Boolean = { false },
        progress: (Long) -> Unit = {},
    ): Written {
        val counted = Counting(out, progress)
        var zipped = 0
        var missing = 0
        ZipOutputStream(counted).use { zip ->
            for ((name, file) in listOf(MANIFEST to manifest, RECORDS to records)) put(zip, name, file, time, stopped = stopped)
            for ((entry, file) in files) {
                if (stopped()) throw Stopped()
                // Its CRC is read first: a file that can't be read is left out before its entry starts.
                val crc = try {
                    crcOf(file)
                } catch (e: IOException) {
                    missing++
                    continue
                }
                put(zip, entry.name, file, time, crc, stopped)
                zipped++
            }
        }
        return Written(counted.count, zipped, missing)
    }

    private fun put(zip: ZipOutputStream, name: String, file: File, time: Long, crc: Long = crcOf(file), stopped: () -> Boolean = { false }) {
        val size = file.length()
        val entry = ZipEntry(name).apply {
            method = ZipEntry.STORED
            this.size = size
            compressedSize = size
            this.crc = crc
            this.time = time
        }
        zip.putNextEntry(entry)
        file.inputStream().use { copyCapped(it, zip, size, stopped) }
        zip.closeEntry()
    }

    /**
     * A backup zipped by [write] into [temp] first, checked (it ends as a zip, its first entries the
     * manifest and the records, its size what was written), and only then copied into the file the
     * user picked, opened by [open]: a backup that fails before that never touches that file, so
     * an earlier good one there stays. [copied] hears how many bytes are in that file. What [write]
     * wrote; [temp] is deleted either way.
     */
    fun writeVia(temp: File, open: () -> OutputStream, copied: (Long) -> Unit = {}, write: (OutputStream) -> Written): Written {
        try {
            temp.parentFile?.mkdirs()
            val written = temp.outputStream().use(write)
            if (temp.length() != written.bytes) throw IOException("short")
            checkEnds(temp)
            ZipFile(temp).use { zip ->
                val names = zip.entries().toList().take(2).map { it.name }
                if (names != listOf(MANIFEST, RECORDS)) throw NotABackup("entries")
            }
            Counting(open(), copied).use { out -> temp.inputStream().use { it.copyTo(out, 64 * 1024) } }
            return written
        } finally {
            temp.delete()
        }
    }

    /** A picked file's bytes into [copy]: a zip is read from its end, and a picked file's stream can't seek. */
    fun copyIn(input: InputStream, copy: File) {
        copy.parentFile?.mkdirs()
        copy.outputStream().use { out -> input.copyTo(out, 64 * 1024) }
    }

    /**
     * The backup in [zipFile]: its manifest into [manifest] and its records into [records].
     * Throws [NotABackup] for anything else: not a zip, data before or after it, an entry
     * compressed, the first two entries not the manifest and the records, an entry over its cap.
     * Returns how many attachments (`files/…`) it holds.
     */
    fun read(zipFile: File, manifest: File, records: File): Int {
        checkEnds(zipFile)
        val zip = try {
            ZipFile(zipFile)
        } catch (e: ZipException) {
            throw NotABackup("not a zip")
        }
        zip.use {
            val entries = it.entries().toList()
            if (entries.size < 2 || entries[0].name != MANIFEST || entries[1].name != RECORDS) throw NotABackup("entries")
            for (e in entries) {
                if (e.method != ZipEntry.STORED) throw NotABackup("compressed")
                if (e.size < 0 || e.size > capOf(e.name) || e.compressedSize != e.size) throw NotABackup("too big")
            }
            extract(it, entries[0], manifest)
            extract(it, entries[1], records)
            return entries.drop(2).count { e -> e.name.startsWith("files/") }
        }
    }

    /**
     * The attachments in [zipFile], a backup [read] checked, in its order (the web's
     * `parseFileName`: `files/` and three UUIDs, nothing else).
     */
    fun files(zipFile: File): List<FileEntry> = ZipFile(zipFile).use { zip -> zip.entries().toList().mapNotNull { fileEntry(it.name) } }

    /** The attachment [entry] of [zipFile] into [to]: stored and under its cap, else [NotABackup]. */
    fun extractFile(zipFile: File, entry: FileEntry, to: File) {
        ZipFile(zipFile).use { zip ->
            val e = zip.getEntry(entry.name) ?: throw NotABackup("no entry")
            if (e.method != ZipEntry.STORED) throw NotABackup("compressed")
            if (e.size < 0 || e.size > MAX_FILE_ENTRY_BYTES || e.compressedSize != e.size) throw NotABackup("too big")
            extract(zip, e, to)
        }
    }

    internal fun fileEntry(name: String): FileEntry? {
        if (!name.startsWith(FILES)) return null
        val parts = name.substring(FILES.length).split('/')
        if (parts.size != 3 || !parts.all { UUID.matches(it) }) return null
        return FileEntry(parts[0], parts[1], parts[2])
    }

    private const val FILES = "files/"
    private val UUID = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

    private fun capOf(name: String) = when (name) {
        MANIFEST -> MAX_MANIFEST_BYTES
        RECORDS -> MAX_RECORDS_BYTES
        else -> MAX_FILE_ENTRY_BYTES
    }

    /**
     * The end of central directory record ends the file, without a comment, and the directory
     * ends right where that record starts: nothing was put after the zip. Zip64 isn't one of ours
     * (neither writer makes it).
     */
    private fun checkEnds(file: File) {
        val length = file.length()
        if (length < END_SIZE) throw NotABackup("too short")
        val end = ByteArray(END_SIZE)
        RandomAccessFile(file, "r").use { f ->
            f.seek(length - END_SIZE)
            f.readFully(end)
        }
        if (u32(end, 0) != END_SIGNATURE) throw NotABackup("trailing data")
        if (u16(end, 20) != 0L) throw NotABackup("comment")
        val dirSize = u32(end, 12)
        val dirAt = u32(end, 16)
        if (dirSize == 0xFFFFFFFFL || dirAt == 0xFFFFFFFFL || u16(end, 10) == 0xFFFFL) throw NotABackup("zip64")
        if (dirAt + dirSize != length - END_SIZE) throw NotABackup("directory")
    }

    /**
     * [entry] into [to], its length and its CRC checked: a stored entry's stream doesn't check
     * the CRC itself, and a damaged or altered entry mustn't pass for a good one.
     */
    private fun extract(zip: ZipFile, entry: ZipEntry, to: File) {
        to.parentFile?.mkdirs()
        val crc = CRC32()
        zip.getInputStream(entry).use { input ->
            to.outputStream().use { out ->
                copyCapped(input, object : FilterOutputStream(out) {
                    override fun write(b: ByteArray, off: Int, len: Int) {
                        crc.update(b, off, len)
                        out.write(b, off, len)
                    }
                }, entry.size)
            }
        }
        if (to.length() != entry.size) throw NotABackup("short")
        if (entry.crc != -1L && crc.value != entry.crc) throw NotABackup("crc")
    }

    /**
     * Copies [input] into [out]; more than [cap] bytes is [NotABackup] (a file that grew while it
     * was zipped, too), and [stopped] true before a piece is [Stopped].
     */
    private fun copyCapped(input: InputStream, out: OutputStream, cap: Long, stopped: () -> Boolean = { false }) {
        var n = 0L
        val buf = ByteArray(64 * 1024)
        while (true) {
            if (stopped()) throw Stopped()
            val r = input.read(buf)
            if (r < 0) break
            n += r
            if (n > cap) throw NotABackup("too big")
            out.write(buf, 0, r)
        }
    }

    private fun crcOf(file: File): Long {
        val crc = CRC32()
        val buf = ByteArray(64 * 1024)
        file.inputStream().use { input ->
            while (true) {
                val r = input.read(buf)
                if (r < 0) break
                crc.update(buf, 0, r)
            }
        }
        return crc.value
    }

    private fun u16(b: ByteArray, at: Int): Long = (b[at].toLong() and 0xFF) or ((b[at + 1].toLong() and 0xFF) shl 8)

    private fun u32(b: ByteArray, at: Int): Long = u16(b, at) or (u16(b, at + 2) shl 16)

    private class Counting(out: OutputStream, private val progress: (Long) -> Unit) : FilterOutputStream(out) {
        var count = 0L

        override fun write(b: Int) {
            out.write(b)
            count++
        }

        override fun write(b: ByteArray, off: Int, len: Int) {
            out.write(b, off, len)
            count += len
            progress(count)
        }
    }

    /** The end of central directory record's size without a comment, and its signature. */
    private const val END_SIZE = 22
    private const val END_SIGNATURE = 0x06054b50L
}
