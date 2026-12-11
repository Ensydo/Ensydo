package com.ensydo.app

import java.io.File
import java.io.InputStream
import java.util.UUID

/**
 * Files picked for an attachment (AttachPickerPlugin), copied into the app until the web code
 * has read them: the WebView reads them through Capacitor's local server, like shared files.
 * Each gets its own folder, so two with the same name don't clash.
 */
class PickedFiles(private val dir: File) {

    class Picked(val path: String, val name: String, val type: String)

    /** Copies `open()`'s stream to `name`. */
    fun add(name: String, type: String?, open: () -> InputStream?): Picked {
        val folder = File(dir, UUID.randomUUID().toString())
        folder.mkdirs()
        val file = File(folder, safeName(name))
        val input = open() ?: throw IllegalStateException("Couldn't read $name")
        input.use { i -> file.outputStream().use { o -> i.copyTo(o) } }
        return Picked(file.absolutePath, file.name, type?.ifEmpty { null } ?: "application/octet-stream")
    }

    /** A file read by the web code: deleted, with its folder. Only files under `dir`. */
    fun done(path: String): Boolean {
        val file = File(path).canonicalFile
        val folder = file.parentFile ?: return false
        if (folder.parentFile != dir.canonicalFile) return false
        return folder.deleteRecursively()
    }

    /** Whatever an earlier start left (the app was closed before the web code read it). */
    fun clear() {
        dir.deleteRecursively()
    }

    companion object {
        /** A name that stays a name: no folders, not empty. */
        fun safeName(name: String): String =
            name.substringAfterLast('/').trim().trimStart('.').ifEmpty { "file" }
    }
}
