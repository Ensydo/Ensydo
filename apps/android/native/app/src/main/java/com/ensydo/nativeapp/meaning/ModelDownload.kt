package com.ensydo.nativeapp.meaning

import android.content.Context
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.ensydo.nativeapp.core.APP_AGENT
import com.ensydo.nativeapp.core.CoreLibrary
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.core.serverConnection
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.DevSwitches
import java.io.File
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock
import java.util.zip.GZIPInputStream
import uniffi.ensydo_core_uniffi.MeaningException
import uniffi.ensydo_core_uniffi.ModelDownload
import uniffi.ensydo_core_uniffi.meaningBaseOfInstance
import uniffi.ensydo_core_uniffi.meaningDownloads
import uniffi.ensydo_core_uniffi.meaningKeepDownload
import uniffi.ensydo_core_uniffi.meaningSweep

/**
 * Gets search by meaning's model (rOhEQvBu, RDDu4kBq): the files the core lists as missing
 * ([meaningDownloads]), each gzipped from where the server says ([meaningBaseOfInstance]), unpacked
 * into `<sha256>.part` in the models directory with both sizes capped, then handed to the core,
 * which checks its size and SHA-256 over the whole file and keeps it, or deletes it
 * ([meaningKeepDownload]). Nothing here decides whether a file is right. Blocking: off the main
 * thread.
 */
class ModelFetch(
    private val dir: File,
    /** Opens [url] for reading (a test's: its own bytes; never the network in tests). */
    private val open: (String) -> InputStream = ::get,
) {
    /**
     * Downloads what's missing from [base]; [progress] gets the bytes so far and in all. False:
     * [stopped] said to stop, or the model was removed ([removing]) since [since] (the download's
     * start). Throws [IOException] (try again later) or [MeaningException] (a file that isn't the
     * model's).
     */
    fun fetch(
        base: String,
        progress: (Long, Long) -> Unit = { _, _ -> },
        stopped: () -> Boolean = { false },
        since: Long = removals(),
    ): Boolean {
        OffMain.check("ModelFetch.fetch")
        // One writer of the `.part` files at a time: a "Download now" replaces a waiting or running
        // download, and the one it replaces may still be writing until it sees it was stopped.
        val halt = { halted || stopped() }
        return writing.withLock {
            // Removed while this one waited: its cancel may not have reached it yet.
            if (removed.get() != since) false else fetchAlone(base, progress, halt)
        }
    }

    /** The file being read now ([unpack]); [stop] closes it. */
    @Volatile
    private var reading: InputStream? = null

    @Volatile
    private var halted = false

    /**
     * Stops the download from another thread: its connection is closed now, so a read that's
     * waiting on a server that stopped answering ends at once, not at the read timeout. A Remove
     * ([removing]) and a log-out ([MeaningFiles.forget]) wait for the download's lock: they mustn't
     * wait on a hanging read. [fetch] then returns false.
     */
    fun stop() {
        halted = true
        reading?.let { runCatching { it.close() } }
    }

    private fun fetchAlone(base: String, progress: (Long, Long) -> Unit, stopped: () -> Boolean): Boolean {
        dir.mkdirs()
        // What isn't the model's goes (an earlier model's files, a download cut off): nothing else
        // writes here while this holds the lock.
        try {
            rust { meaningSweep(dir.path) }
        } catch (e: MeaningException) {
            Log.w(TAG, "the models directory wasn't swept: ${e::class.simpleName}")
        }
        val files = rust { meaningDownloads(dir.path, base) }
        val total = files.sumOf { it.download.toLong() }
        var done = 0L
        for (file in files) {
            if (stopped()) return false
            val tmp = File(dir, file.sha256 + ".part")
            try {
                val unpacked = try {
                    unpack(file, tmp, stopped) { n -> progress(done + n, total) }
                } catch (e: IOException) {
                    // Its connection closed by [stop]: stopped, not failed.
                    if (stopped()) return false
                    throw e
                }
                if (!unpacked) return false
                rust { meaningKeepDownload(dir.path, tmp.path, file.sha256) }
            } finally {
                // Kept: renamed; refused: deleted by the core; cut off: deleted here.
                tmp.delete()
            }
            done += file.download.toLong()
            progress(done, total)
        }
        return true
    }

    private fun unpack(file: ModelDownload, tmp: File, stopped: () -> Boolean, read: (Long) -> Unit): Boolean {
        val raw = open(file.url)
        reading = raw
        // A [stop] before [reading] was set: it closed nothing, so it's seen here.
        if (stopped()) {
            runCatching { raw.close() }
            return false
        }
        try {
            return unpackFrom(Capped(raw, file.download.toLong()), file, tmp, stopped, read)
        } finally {
            reading = null
        }
    }

    private fun unpackFrom(packed: Capped, file: ModelDownload, tmp: File, stopped: () -> Boolean, read: (Long) -> Unit): Boolean {
        GZIPInputStream(packed, BUFFER).use { input ->
            tmp.outputStream().use { out ->
                val buf = ByteArray(BUFFER)
                var size = 0L
                var shown = 0L
                while (true) {
                    if (stopped()) return false
                    val n = input.read(buf)
                    if (n < 0) break
                    size += n
                    if (size > file.size.toLong()) throw IOException("larger than the model's file")
                    out.write(buf, 0, n)
                    if (packed.count - shown >= STEP) {
                        shown = packed.count
                        read(shown)
                    }
                }
            }
        }
        return true
    }

    /** Reads [limit] bytes at most: a longer answer fails. */
    private class Capped(input: InputStream, private val limit: Long) : FilterInputStream(input) {
        var count = 0L
            private set

        override fun read(): Int = super.read().also { if (it >= 0) add(1) }

        override fun read(b: ByteArray, off: Int, len: Int): Int = super.read(b, off, len).also { if (it > 0) add(it.toLong()) }

        private fun add(n: Long) {
            count += n
            if (count > limit) throw IOException("longer than the model's download")
        }
    }

    companion object {
        private const val TAG = "EnsydoMeaning"
        private const val BUFFER = 64 * 1024

        /** Held while the model's files are written ([fetch]) or removed ([removing]): this process is their only writer. */
        internal val writing = ReentrantLock()

        /** Removals of the model so far ([removing]). */
        private val removed = AtomicLong()

        /** Removals so far: a download takes this as it starts, and [fetch] writes nothing once it's moved on. */
        fun removals(): Long = removed.get()

        /**
         * Settings' Remove: [remove] deletes the model's files once no download writes them (one that
         * was asked to stop may still be keeping its last file, which would come back after the
         * removal), and a download that began before it writes nothing after it ([fetch]'s `since`).
         */
        fun <T> removing(remove: () -> T): T = writing.withLock {
            removed.incrementAndGet()
            remove()
        }

        /** Progress at most every this many bytes. */
        private const val STEP = 1L shl 20

        /** `/api/instance`'s answer is a few hundred bytes: one over this is no answer. */
        internal const val INSTANCE_MAX = 64 * 1024

        /** [input] whole, if it's [max] bytes at most; else an [IOException]. */
        internal fun capped(input: InputStream, max: Int): ByteArray {
            val out = java.io.ByteArrayOutputStream()
            val buf = ByteArray(8 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) return out.toByteArray()
                if (out.size() + n > max) throw IOException("the server's answer is too long")
                out.write(buf, 0, n)
            }
        }

        /**
         * The server's `/api/instance`, as every request to the server goes ([serverConnection]): https,
         * or plain http only on this phone's own network. No session is sent.
         */
        internal fun instance(url: String): InputStream {
            val conn = serverConnection(url)
            conn.connectTimeout = 15_000
            conn.readTimeout = 30_000
            conn.setRequestProperty("User-Agent", APP_AGENT)
            val status = conn.responseCode
            if (status != HttpURLConnection.HTTP_OK) {
                conn.disconnect()
                throw IOException("the server's instance: HTTP $status")
            }
            return conn.inputStream
        }

        /** The model's files: public, checked by their hash, no session sent; from wherever the server said. */
        private fun get(url: String): InputStream {
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.connectTimeout = 15_000
            conn.readTimeout = 60_000
            conn.setRequestProperty("User-Agent", APP_AGENT)
            val status = conn.responseCode
            if (status != HttpURLConnection.HTTP_OK) {
                conn.disconnect()
                throw IOException("the model's file: HTTP $status")
            }
            return Disconnecting(conn)
        }

        /**
         * [conn]'s body; closing it closes the connection first, so a close from another thread
         * ([stop]) ends a read that's waiting on the server (closing the stream alone could wait).
         */
        private class Disconnecting(private val conn: HttpURLConnection) : FilterInputStream(conn.inputStream) {
            override fun close() {
                conn.disconnect()
                runCatching { super.close() }
            }
        }

        /**
         * Where [server] says the model is (`/api/instance`'s `models`), kept as the last known
         * ([MeaningPrefs.knownBase]); the server can't be asked: the last known. Null: nowhere.
         */
        fun baseOf(server: String, prefs: MeaningPrefs, open: (String) -> InputStream = ::instance): String? {
            OffMain.check("ModelFetch.baseOf")
            val body = try {
                open(server.trimEnd('/') + "/api/instance").use { capped(it, INSTANCE_MAX) }.toString(Charsets.UTF_8)
            } catch (e: IOException) {
                Log.w(TAG, "the server's models weren't read: ${e::class.simpleName}")
                return prefs.knownBase
            }
            return rust { meaningBaseOfInstance(server, body) }.also { prefs.knownBase = it }
        }
    }
}

/**
 * The model's download in the background (RDDu4kBq): on Wi-Fi (an unmetered network) while
 * charging, by itself once a profile with a server opens ([auto]); "Download now" ([now]) with any
 * network, mobile data too, without asking: as the old app (apps/web meaning.svelte.ts
 * `mayDownloadNow`, `downloadNow`). Never on a phone low on memory. The only writer of the model's
 * files ([ModelFetch]; the old app's copy is other files, only deleted: [OldModel]). Silent: no notification; Settings › Assist & search shows its progress. One at a time.
 */
class MeaningDownloadWork(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val c = applicationContext
        val prefs = MeaningPrefs.of(c)
        if (!DevStore.onNow(c, DevSwitches.Meaning) || !prefs.on || MeaningFiles.lowRam(c)) return Result.success()
        val server = inputData.getString(SERVER) ?: return Result.success()
        // Before anything that waits: a Remove from here on stops this download.
        val since = ModelFetch.removals()
        return try {
            CoreLibrary.load()
            val base = ModelFetch.baseOf(server, prefs) ?: return Result.success()
            val fetch = ModelFetch(MeaningFiles.modelsDir(c)).also { running = it }
            // Stopped before it was set: onStopped found nothing to stop.
            if (isStopped) fetch.stop()
            val fetched = fetch.fetch(
                base,
                progress = { done, total -> setProgressAsync(workDataOf(DONE to done, TOTAL to total)) },
                stopped = { isStopped },
                since = since,
            )
            if (fetched) Result.success() else Result.retry()
        } catch (e: IOException) {
            Log.w(TAG, "the model's download: ${e::class.simpleName}")
            Result.retry()
        } catch (e: MeaningException) {
            // A file that isn't the model's: not again by itself (Settings offers Download now).
            Log.w(TAG, "the model's download was refused: ${e::class.simpleName}")
            Result.failure(workDataOf(FAILED to (e.message ?: e::class.simpleName)))
        } finally {
            running = null
        }
    }

    /** The download under way, for [onStopped]. */
    @Volatile
    private var running: ModelFetch? = null

    /** Cancelled (a Remove, a log-out, a Download now replacing it): its connection closes now ([ModelFetch.stop]). */
    override fun onStopped() {
        running?.stop()
    }

    companion object {
        private const val TAG = "EnsydoMeaning"
        const val NAME = "meaning-model"
        const val SERVER = "server"
        const val DONE = "done"
        const val TOTAL = "total"
        const val FAILED = "failed"

        /** By itself: on Wi-Fi while charging; one already waiting or running stays. */
        fun auto(context: Context, server: String) = enqueue(context, server, now = false)

        /** "Download now": with any network, in place of one waiting. */
        fun now(context: Context, server: String) = enqueue(context, server, now = true)

        fun cancel(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(NAME)
        }

        private fun enqueue(context: Context, server: String, now: Boolean) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(if (now) NetworkType.CONNECTED else NetworkType.UNMETERED)
                .setRequiresCharging(!now)
                .setRequiresStorageNotLow(true)
                .build()
            val work = OneTimeWorkRequestBuilder<MeaningDownloadWork>()
                .setConstraints(constraints)
                .setInputData(Data.Builder().putString(SERVER, server).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(NAME, if (now) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.KEEP, work)
        }
    }
}
