package com.ensydo.nativeapp.core

import android.content.Context
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile

/**
 * Whether the Capacitor app's data has been taken over (movein/Move.kt; both apps are
 * `com.ensydo.app`, this one installed over that one). Until it's settled nobody is signed in as
 * far as anything else here is concerned ([DeviceKeys.session]) and nothing makes a storage key or a
 * profile: reminders, sync, backups, wakes and the app itself wait.
 *
 * The files are in `noBackupFilesDir/move/`: `began` before the first change to what this app keeps,
 * `done` once everything is in place. A store or a session here without `began` is this app's own
 * and never written over.
 */
object MoveGate {
    @Volatile
    private var known: File? = null

    fun dir(c: Context) = File(c.noBackupFilesDir, "move")
    private fun began(c: Context) = File(dir(c), "began")
    private fun done(c: Context) = File(dir(c), "done")

    /** Where the Capacitor app's WebView kept its data: without it there was no such app here. */
    private fun oldData(c: Context) = File(c.dataDir, "app_webview")

    /**
     * True once nothing has to be moved (any more). A few file checks, then remembered: the one
     * disk read an activity's start may do on the main thread. The first start of a new
     * installation settles it, before a WebView of this app's own makes that folder.
     */
    fun settled(c: Context): Boolean {
        val done = done(c)
        if (known == done) return true
        if (!done.exists()) {
            val old = oldData(c).exists()
            val own = !began(c).exists() && DeviceKeys(c).inUse()
            if (old && !own) return false
            settle(c)
        }
        known = done
        return true
    }

    /** The move starts to change what this app keeps: from now on it may write over it, until [settle]. */
    fun begin(c: Context) = write(began(c))

    /** Everything is in place, or there was nothing. */
    fun settle(c: Context) = write(done(c))

    private fun write(f: File) {
        val dir = f.parentFile!!
        if (!dir.isDirectory && !dir.mkdirs()) throw IOException("can't make ${dir.name}")
        FileOutputStream(f).use { it.fd.sync() }
        syncDir(dir)
    }

    /** A folder's own entries on the disk (a rename in it survives a power cut). */
    fun syncDir(dir: File) = LocalMoves.syncDirectory(dir)

    /** A file's content on the disk. */
    fun sync(f: File) = RandomAccessFile(f, "rw").use { it.fd.sync() }

    /** For tests: each has a folder of its own, but one process. */
    @androidx.annotation.VisibleForTesting
    fun forget() {
        known = null
    }
}

/** The Capacitor app's data isn't here yet ([MoveGate]). */
class MoveOpenException : IOException("the old app's data hasn't been moved yet")
