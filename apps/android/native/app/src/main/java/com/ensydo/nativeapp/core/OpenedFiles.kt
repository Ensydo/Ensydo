package com.ensydo.nativeapp.core

import java.io.File

/**
 * The plaintext files an `open` hands to the shell (`Outcome::Opened`'s `file`,
 * `<transfer>.plain` in the transfers' directory): the core leaves them to the shell, which shows
 * them, then discards them here. Blocking file work: call it off the main thread. Names are
 * content-free (transfer names), and still never logged.
 */
class OpenedFiles(private val dir: File) {
    /** [name]'s file, or null when it isn't a bare `.plain` name of the core's. */
    fun file(name: String): File? = if (name.endsWith(PLAIN) && name.length > PLAIN.length && Transfers.isBare(name)) File(dir, name) else null

    /** Deletes [name]'s file (nothing when it's gone, or isn't an opened file's name). */
    fun discard(name: String) {
        file(name)?.delete()
    }

    /**
     * Deletes every opened file left over from before [olderThan] (handed to another app, or a run
     * that ended while one showed); how many. One opened since then is on screen now: it stays.
     */
    fun sweep(olderThan: Long): Int =
        dir.listFiles { f -> f.isFile && f.name.endsWith(PLAIN) && f.lastModified() < olderThan }?.count { it.delete() } ?: 0

    companion object {
        private const val PLAIN = ".plain"
    }
}
