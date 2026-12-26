package com.ensydo.nativeapp.meaning

import android.app.ActivityManager
import android.content.Context
import android.content.SharedPreferences
import com.ensydo.nativeapp.core.OffMain
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Where search by meaning keeps its files (rOhEQvBu; docs/crypto-details.md, "Search by meaning"):
 * the model's files in [modelsDir] (public, the same for every account: kept at a log-out, as the
 * web keeps them), and the index of the account or profile beside its store, `<store>-meaning`
 * (sealed with the store's key: gone at a log-out and at Delete everything, [forget]).
 */
object MeaningFiles {
    /** The model's files, named by their SHA-256; not in backups. */
    fun modelsDir(context: Context): File = File(context.noBackupFilesDir, "meaning-model")

    /** The index of the store at [db]. */
    fun indexOf(db: File): File = File(db.path + "-meaning")

    /** The index's files (SQLite's journal beside it). */
    private fun indexFiles(db: File): List<File> = indexOf(db).let { listOf(it, File(it.path + "-wal"), File(it.path + "-shm")) }

    /** The index that's open, until it's closed ([MeaningRunner.close]): [forget] waits for it. */
    internal val closing = AtomicReference<CountDownLatch?>(null)

    /**
     * Deletes the index of the store at [db] (a log-out, Delete everything), after the one open
     * closed (at most [CLOSE_WAIT_MS]). The model stays. Blocking: off the main thread.
     */
    fun forget(db: File) {
        OffMain.check("MeaningFiles.forget")
        closing.get()?.await(CLOSE_WAIT_MS, TimeUnit.MILLISECONDS)
        for (f in indexFiles(db)) runCatching { f.delete() }
    }

    /**
     * At a log-out or Delete everything: the model's download that was asked for that account stops,
     * and where its server said the model is goes (the next one's server says its own). The model's
     * files stay, as on the web. Blocking: off the main thread.
     */
    fun signedOut(context: Context) {
        OffMain.check("MeaningFiles.signedOut")
        runCatching { MeaningDownloadWork.cancel(context) }
        MeaningPrefs.of(context).knownBase = null
    }

    /**
     * A phone Android calls low on memory: search by meaning never loads there (the model takes
     * ~330 MB while loaded, ~490 MB at its load), and the search is the ordinary one.
     */
    fun lowRam(context: Context): Boolean =
        context.getSystemService(ActivityManager::class.java)?.isLowRamDevice == true

    private const val CLOSE_WAIT_MS = 10_000L
}

/**
 * Search by meaning's choices on this device, in the SharedPreferences "meaning": on (the web's
 * `ensydo:meaning-on`, on unless turned off), and where the model downloads from as the server
 * last said (the web's `ensydo:meaning-base-known`). Read off the main thread.
 */
class MeaningPrefs(private val prefs: () -> SharedPreferences) {
    var on: Boolean
        get() = prefs().getBoolean(ON, true)
        set(value) {
            prefs().edit().putBoolean(ON, value).apply()
        }

    /** The last base a server named; null: none yet, or it offers no model. */
    var knownBase: String?
        get() = prefs().getString(BASE, null)
        set(value) {
            prefs().edit().apply { if (value == null) remove(BASE) else putString(BASE, value) }.apply()
        }

    companion object {
        private const val NAME = "meaning"
        private const val ON = "on"
        private const val BASE = "base-known"

        fun of(context: Context): MeaningPrefs = context.applicationContext.let { c -> MeaningPrefs { c.getSharedPreferences(NAME, Context.MODE_PRIVATE) } }
    }
}
