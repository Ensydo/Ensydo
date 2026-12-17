package com.ensydo.nativeapp.core

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * The files the app makes itself to attach (attachments.camera-scan): a photo the camera app
 * writes, a scanned document copied out of the scanner's own cache. Each is alone in a folder of
 * its own under [dir] (the transfers' `taken/`, which the FileProvider shares with the camera
 * app), so it keeps its name ("Scan 2026-10-29 14.05.pdf") even when two are taken in the same
 * minute. The core reads it like a picked file; once its attach has ended it's [discard]ed.
 * Blocking file work: call it off the main thread.
 */
class TakenFiles(dirOf: () -> File) {
    /** Resolved on first use, off the main thread (the app's cache directory is a disk read). */
    private val dir by lazy(dirOf)

    constructor(dir: File) : this({ dir })

    /** A new, empty file named [name] in a folder of its own; null when it can't be made. */
    fun create(name: String): File? = if (!isBare(name)) null else try {
        dir.mkdirs()
        val folder = Files.createTempDirectory(dir.toPath(), "t").toFile()
        File(folder, name).apply { createNewFile() }
    } catch (_: IOException) {
        null
    }

    /** A new file named [name] holding [source]'s bytes (the scanner's document); null when it couldn't be copied. */
    fun copy(name: String, source: () -> InputStream?): File? {
        val file = create(name) ?: return null
        val copied = try {
            source()?.use { input -> file.outputStream().use { input.copyTo(it) } } != null
        } catch (_: IOException) {
            false
        }
        return if (copied) file else null.also { discard(file) }
    }

    /** [path] as one of this app's taken files; null for anything else (only these are ever deleted or attached as taken). */
    fun own(path: String): File? {
        val file = File(path)
        val folder = file.parentFile ?: return null
        return if (isBare(file.name) && folder.parentFile?.canonicalFile == dir.canonicalFile) file else null
    }

    /** Deletes a taken file and its folder (nothing when it's gone or isn't one). */
    fun discard(file: File) {
        val own = own(file.path) ?: return
        own.delete()
        own.parentFile?.delete()
    }

    /**
     * Deletes what's left from before [olderThan] (a run that ended while one uploaded). A newer
     * one may be a photo the camera app is writing while this process was restarted: it stays.
     */
    fun sweep(olderThan: Long): Int =
        dir.listFiles()?.filter { it.lastModified() < olderThan }?.count { it.deleteRecursively() } ?: 0

    companion object {
        /** The taken files' folder: `taken/` in the transfers' directory ([Transfers.dirOf]). */
        fun dirOf(context: android.content.Context) = File(Transfers.dirOf(context), "taken")

        private val minute = DateTimeFormatter.ofPattern("yyyy-MM-dd HH.mm", Locale.ROOT)

        /** "Photo 2026-10-29 14.05.jpg": sorts by date, as the Android app's scans are named. */
        fun photoName(at: Long, zone: ZoneId = ZoneId.systemDefault()) = "Photo " + minute.format(Instant.ofEpochMilli(at).atZone(zone)) + ".jpg"

        /** "Scan 2026-10-29 14.05.pdf", as the Capacitor app names a scan (AttachPickerPlugin `scanName`). */
        fun scanName(at: Long, zone: ZoneId = ZoneId.systemDefault()) = "Scan " + minute.format(Instant.ofEpochMilli(at).atZone(zone)) + ".pdf"

        private fun isBare(name: String) = name.isNotEmpty() && '/' !in name && '\\' !in name && name != "." && name != ".."
    }
}
