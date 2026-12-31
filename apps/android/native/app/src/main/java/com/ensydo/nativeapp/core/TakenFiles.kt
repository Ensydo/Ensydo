package com.ensydo.nativeapp.core

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * The files the app makes itself to attach (attachments.camera-scan): a photo the camera app
 * writes, a scanned document copied out of the scanner's own cache. Each is alone in a folder of
 * its own under [dir] (the app's `taken/`, which the FileProvider shares with the camera
 * app), so it keeps its name ("Scan 2026-10-29 14.05.pdf") even when two are taken in the same
 * minute. The core reads it like a picked file. It's the only copy: it's [discard]ed only once
 * its upload has succeeded. Next to it, the task it's for ([ITEM]), so a file whose upload failed
 * is offered again on that task's card, after a restart too ([leftovers]); and the one capture
 * under way ([Pending]), so the camera's or the scanner's result reaches its task even when the
 * activity or the process was made anew behind them.
 * Blocking file work: call it off the main thread.
 */
class TakenFiles(dirOf: () -> File) {
    /** Resolved on first use, off the main thread (the app's files directory is a disk read). */
    private val dir by lazy(dirOf)

    constructor(dir: File) : this({ dir })

    /** A new, empty file named [name] in a folder of its own, for [item] (a task or comment) when given, to take the place of its attachment ([replaces]) when it's an edited picture; [imported] with an import; null when it can't be made. */
    fun create(name: String, item: String? = null, replaces: Replaces? = null, imported: Imported? = null): File? = if (!isBare(name) || name in OURS) null else try {
        dir.mkdirs()
        val folder = Files.createTempDirectory(dir.toPath(), "t").toFile()
        // The task first: a folder never holds a photo without it.
        item?.let { File(folder, ITEM).writeText(it) }
        replaces?.let { File(folder, REPLACES).writeText(it.id + "\n" + it.type) }
        imported?.let { File(folder, IMPORTED).writeText(it.addedAt + "\n" + it.kind) }
        File(folder, name).apply { createNewFile() }
    } catch (_: IOException) {
        null
    }

    /** A new file named [name] holding [source]'s bytes (the scanner's document), for [item], in place of what it [replaces], [imported] with an import; null when it couldn't be copied. */
    fun copy(name: String, item: String? = null, replaces: Replaces? = null, imported: Imported? = null, source: () -> InputStream?): File? {
        val file = create(name, item, replaces, imported) ?: return null
        // Under another name until it's whole: half a copy would go up as the file after the app was ended.
        val next = File(file.parentFile, NEXT)
        val copied = try {
            source()?.use { input ->
                next.outputStream().use { input.copyTo(it) }
                Files.move(next.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } != null
        } catch (_: IOException) {
            false
        }
        return if (copied) file else null.also { discard(file) }
    }

    // @feature:capture.share-target
    /** [from], a kept share's file in this app's storage, as a new file named [name] for [item]: moved, not copied; null when it couldn't be. */
    fun adopt(from: File, name: String, item: String): File? {
        val file = create(name, item) ?: return null
        return try {
            file.also { Files.move(from.toPath(), it.toPath(), StandardCopyOption.REPLACE_EXISTING) }
        } catch (_: IOException) {
            null.also { discard(file) }
        }
    }

    // @feature:attachments.edit-picture
    /** A new folder for a picture being edited: a copy of [original], for [item], to take the place of [replaces]; it holds no taken file until it's [edited]. Null when it can't be made. */
    fun edit(original: File, item: String, replaces: Replaces?): File? = try {
        dir.mkdirs()
        val folder = Files.createTempDirectory(dir.toPath(), "t").toFile()
        try {
            File(folder, ITEM).writeText(item)
            replaces?.let { File(folder, REPLACES).writeText(it.id + "\n" + it.type) }
            original.copyTo(File(folder, ORIGINAL))
            folder
        } catch (_: IOException) {
            null.also { folder.deleteRecursively() }
        }
    } catch (_: IOException) {
        null
    }

    /** The edits so far of the picture in [folder] are now [text]. Replaced as a whole; false when they couldn't be written. */
    fun edits(folder: File, text: String): Boolean {
        val next = File(folder, NEXT)
        return runCatching {
            next.writeText(text)
            Files.move(next.toPath(), File(folder, EDITS).toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        }.onFailure { next.delete() }.isSuccess
    }

    /** The edits kept in [folder]. */
    fun edits(folder: File): String? = runCatching { File(folder, EDITS).readText() }.getOrNull()

    /** The folders of edited pictures that aren't written yet. */
    fun unfinished(): List<File> = folders().filter { File(it, EDITS).isFile && takenIn(it) == null }

    /** The edited picture of [folder], written by [write] from its original, is now its taken file, called [name]; null when it couldn't be written (then all stays). */
    fun edited(folder: File, name: String, write: (original: File, to: File) -> Boolean): File? {
        if (!isBare(name) || name in OURS) return null
        val next = File(folder, NEXT)
        val file = File(folder, name)
        return runCatching {
            check(write(File(folder, ORIGINAL), next))
            Files.move(next.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE)
            listOf(ORIGINAL, EDITS, TRYING).forEach { File(folder, it).delete() }
            file
        }.onFailure { next.delete() }.getOrNull()
    }

    /** The edited picture of [folder] is about to be written at a start; true when the app ended in the one before (then it's left out this once). */
    fun trying(folder: File): Boolean = File(folder, TRYING).let { it.delete() || runCatching { it.createNewFile() }.isFailure }

    /** That start got past it. */
    fun tried(folder: File) {
        File(folder, TRYING).delete()
    }

    /** The picture being edited in [folder] goes, with its edits. */
    fun dropEdit(folder: File) {
        if (folder.parentFile?.canonicalFile == dir.canonicalFile) folder.deleteRecursively()
    }

    // @feature:attachments.drawing
    /** Taken file [file] now holds [text] (a drawing's changes so far). Replaced as a whole, so an app ended meanwhile leaves the one before; false when it couldn't be written. */
    fun rewrite(file: File, text: String): Boolean {
        val own = own(file.path) ?: return false
        val next = File(own.parentFile, NEXT)
        return runCatching {
            next.writeText(text)
            Files.move(next.toPath(), own.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        }.onFailure { next.delete() }.isSuccess
    }

    /** [path] as one of this app's taken files; null for anything else (only these are ever deleted or attached as taken). */
    fun own(path: String): File? {
        val file = File(path)
        val folder = file.parentFile ?: return null
        return if (isBare(file.name) && file.name !in OURS && folder.parentFile?.canonicalFile == dir.canonicalFile) file else null
    }

    /** The task or comment [file] is for; null when it's not one of these or says none. */
    fun itemOf(file: File): String? {
        val own = own(file.path) ?: return null
        return runCatching { File(own.parentFile, ITEM).readText().trim() }.getOrNull()?.takeIf { it.isNotEmpty() }
    }

    // @feature:attachments.edit-picture
    /** An edited picture's original: attachment [id], whose place it takes once it's attached; [type] is the edited one's. */
    class Replaces(val id: String, val type: String)

    /** What [file] takes the place of; null for a photo or a scan. */
    fun replaces(file: File): Replaces? {
        val own = own(file.path) ?: return null
        val (id, type) = runCatching { File(own.parentFile, REPLACES).readLines() }.getOrNull()?.takeIf { it.size == 2 } ?: return null
        return Replaces(id, type)
    }

    // @feature:import.google-keep
    /** A file an import brought: when it was added ([addedAt]), the same in every import, so it's on its note once; and its type ([kind]). */
    data class Imported(val addedAt: String, val kind: String)

    /** What the import said of [file]; null for one the person took. */
    fun imported(file: File): Imported? {
        val own = own(file.path) ?: return null
        val lines = runCatching { File(own.parentFile, IMPORTED).readLines() }.getOrNull() ?: return null
        return lines.firstOrNull()?.takeIf { it.isNotEmpty() }?.let { Imported(it, lines.getOrElse(1) { "" }) }
    }

    /** Whether another file of [bytes] fits, with room left for the rest of the device. */
    fun fits(bytes: Long): Boolean {
        dir.mkdirs()
        return dir.usableSpace > bytes + ROOM
    }

    // @feature:attachments.drawing
    /** Taken file [file] now takes the place of [replaces] (what it was for became that). */
    fun replace(file: File, replaces: Replaces) = put(file, REPLACES, replaces.id + "\n" + replaces.type)

    /** Taken file [file] is now for [item] (a new task's card's, once the task is added). Replaced as a whole: never a photo without its task. */
    fun assign(file: File, item: String) = put(file, ITEM, item)

    /** Writes [text] into [name] next to taken file [file], whole or not at all. */
    private fun put(file: File, name: String, text: String) {
        val own = own(file.path)?.takeIf { it.isFile } ?: return
        val next = File(own.parentFile, NEXT_ITEM)
        runCatching {
            next.writeText(text)
            Files.move(next.toPath(), File(own.parentFile, name).toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        }.onFailure { next.delete() }
    }

    /**
     * Deletes a taken file and its folder (nothing when it's gone or isn't one). Only once its
     * upload has succeeded, or when it holds nothing (the camera left without a photo).
     */
    fun discard(file: File) {
        val own = own(file.path) ?: return
        own.delete()
        OURS.forEach { File(own.parentFile, it).delete() }
        own.parentFile?.delete()
    }

    /**
     * The photos and scans left from an earlier run whose upload never succeeded (it failed, or
     * the app ended first), with the task each is for; not [except] (the capture under way).
     */
    fun leftovers(except: String? = null): List<Pair<File, String>> =
        folders().mapNotNull { folder ->
            val file = takenIn(folder)?.takeIf { it.length() > 0 && it.path != except } ?: return@mapNotNull null
            itemOf(file)?.let { file to it }
        }

    /**
     * Deletes what's left from before [olderThan] that holds nothing to lose: a folder without a
     * photo or scan in it, or with an empty one (the camera left without writing). A file with
     * something in it is the only copy of a photo whose upload never succeeded: it stays, and
     * [leftovers] offers it again; so do a picture's edits ([unfinished]). A newer folder may be a photo the camera app is writing while
     * this process was restarted: it stays too.
     */
    fun sweep(olderThan: Long): Int =
        folders().filter { it.lastModified() < olderThan && !File(it, EDITS).isFile && (takenIn(it)?.length() ?: 0L) == 0L }.count { it.deleteRecursively() }

    /**
     * Deletes every taken file, the ones whose upload never succeeded included, and the capture
     * under way: the account they were for has signed out of this device.
     */
    fun forget() {
        dir.deleteRecursively()
    }

    /** The taken files' folders (not [PENDING]). */
    private fun folders(): List<File> = dir.listFiles()?.filter { it.isDirectory }.orEmpty()

    /** The photo or scan in [folder]; null when there's none. */
    private fun takenIn(folder: File): File? = folder.listFiles()?.firstOrNull { it.isFile && it.name !in OURS }

    /**
     * The capture under way: what the camera, the scanner or a picker was started for. Kept on
     * disk, so its result reaches [Pending.item] when the activity or the process is made anew
     * while the other app is in front.
     */
    fun expect(pending: Pending) {
        dir.mkdirs()
        val record = File(dir, PENDING)
        val next = File(dir, "$PENDING.new")
        next.writeText(listOf(pending.kind.name, pending.item, pending.path.orEmpty()).joinToString("\n"))
        if (!next.renameTo(record)) next.delete()
    }

    /** The capture [expect]ed, when it's of [kind], taken off the record; null when there's none. */
    fun taken(kind: Pending.Kind): Pending? {
        val p = pending()?.takeIf { it.kind == kind } ?: return null
        File(dir, PENDING).delete()
        return p
    }

    /** The capture [expect]ed, still on the record; null when there's none. */
    fun pending(): Pending? = runCatching {
        val parts = File(dir, PENDING).readText().split('\n')
        val item = parts.getOrNull(1).orEmpty()
        Pending(Pending.Kind.valueOf(parts[0]), item, parts.getOrNull(2)?.ifEmpty { null }).takeIf { item.isNotEmpty() }
    }.getOrNull()

    /** A capture under way ([expect]): its [kind], the task or comment it's for, and the file the camera writes ([path]). */
    data class Pending(val kind: Kind, val item: String, val path: String? = null) {
        enum class Kind { Photo, Scan, Photos, Files }
    }

    companion object {
        /** Next to a taken file: the task or comment it's for. */
        private const val ITEM = ".item"
        
        /** [ITEM] or [REPLACES] while it's written anew. */
        private const val NEXT_ITEM = "$ITEM.new"

        /** Next to an edited picture: what it takes the place of ([Replaces]). */
        private const val REPLACES = ".replaces"

        /** Next to an import's file: what the import said of it ([Imported]). */
        private const val IMPORTED = ".import"

        /** What stays free on the device ([fits]). */
        private const val ROOM = 200L * 1024 * 1024

        /** The taken file itself while it's written anew ([rewrite]), or a picture's edits are. */
        private const val NEXT = ".next"

        /** A picture being edited, as it was, and its edits so far. */
        private const val ORIGINAL = ".original"
        private const val EDITS = ".edits"

        /** While a start writes it with them. */
        private const val TRYING = ".trying"

        /** The names next to a taken file, never one's own. */
        private val OURS = setOf(ITEM, NEXT_ITEM, REPLACES, IMPORTED, NEXT, ORIGINAL, EDITS, TRYING)

        /** In the folder: the capture under way. */
        private const val PENDING = ".pending"

        /**
         * The taken files' folder: `taken/` in the app's files, not its cache, which the system may
         * clear when space runs low (a photo there is the only copy until its upload succeeds).
         */
        fun dirOf(context: android.content.Context) = File(context.applicationContext.filesDir, "taken")

        // @feature:import.google-keep
        /** In the folder: a Google Keep import is under way (`KeepOpen`). */
        fun importOpen(context: android.content.Context) = File(dirOf(context), ".importing")

        private val minute = DateTimeFormatter.ofPattern("yyyy-MM-dd HH.mm", Locale.ROOT)

        /** "Photo 2026-10-29 14.05.jpg": sorts by date, as the Android app's scans are named. */
        fun photoName(at: Long, zone: ZoneId = ZoneId.systemDefault()) = "Photo " + minute.format(Instant.ofEpochMilli(at).atZone(zone)) + ".jpg"

        /** "Scan 2026-10-29 14.05.pdf", as the Capacitor app names a scan (AttachPickerPlugin `scanName`). */
        fun scanName(at: Long, zone: ZoneId = ZoneId.systemDefault()) = "Scan " + minute.format(Instant.ofEpochMilli(at).atZone(zone)) + ".pdf"

        private fun isBare(name: String) = name.isNotEmpty() && '/' !in name && '\\' !in name && name != "." && name != ".."
    }
}
