package com.ensydo.nativeapp.meaning

import android.content.Context
import android.util.Base64
import android.util.Log
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.ensydo.nativeapp.core.CoreLibrary
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.movein.OldData
import com.ensydo.nativeapp.movein.OldDataException
import com.ensydo.nativeapp.movein.OldPage
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.DevSwitches
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.MeaningException
import uniffi.ensydo_core_uniffi.meaningDownloads
import uniffi.ensydo_core_uniffi.meaningKeepDownload

/**
 * The model the Capacitor app downloaded for search by meaning (rOhEQvBu): the same files as this
 * app's (apps/web `lib/meaning/model.ts`, the core's `meaning/model.rs`: the same SHA-256 each), kept
 * in its WebView's Cache Storage, the cache `ensydo-model` under `https://localhost`
 * (`app_webview/Default/Service Worker/CacheStorage/…`), ~124 MB with ONNX Runtime's WASM.
 *
 * Once, after the move: each file this app lacks is read out of that cache by the old app's page
 * ([OldPage], `cached`/`cachedPart` in assets/movein/page.js), written beside the models as a
 * `.part` and handed to the core, which keeps it only when its size and SHA-256 over the whole
 * file are the model's ([meaningKeepDownload]); anything else is deleted and downloaded as usual.
 * Then the old cache is deleted (`dropCache` in forget.js), so nothing is kept twice. On a phone
 * low on memory nothing is taken (search by meaning never loads there): the old cache only goes.
 * Done again only when the old app ran since (somebody went back to it and returned).
 */
object OldModel {
    private const val TAG = "EnsydoMeaning"

    /** The old app's cache, and its keys (apps/web model.ts `MODEL_CACHE`, embed.worker.ts `keyOf`). */
    const val CACHE = "ensydo-model"

    fun keyOf(sha256: String) = "/$CACHE/$sha256"

    private val one = Mutex()

    private fun marker(c: Context) = File(MoveGate.dir(c), "old-model")

    /** Whether there's an old app's data whose model hasn't been seen to (or the old app ran again since). */
    fun due(c: Context): Boolean {
        if (!MoveGate.hasOldData(c) || !MoveGate.settled(c)) return false
        val m = marker(c)
        return !m.exists() || MoveGate.ranSince(c, runCatching { m.readText() }.getOrDefault(""))
    }

    /**
     * Takes what of the model is missing in [dir] from the old app's cache when [take], then deletes
     * that cache. True once it's done (or there was nothing to do); false: tried again later.
     * Blocking: off the main thread.
     */
    internal suspend fun run(
        c: Context,
        dir: File,
        take: Boolean,
        open: suspend (suspend (OldData) -> Unit) -> Unit = { use -> OldPage.open(c, forget = true, use = use) },
    ): Boolean = withContext(Dispatchers.IO) {
        one.withLock {
            if (!due(c)) return@withLock true
            try {
                open { old ->
                    if (take) takeOver(old, dir)
                    old.ask("dropCache", JSONObject().put("cache", CACHE))
                }
                MoveGate.note(marker(c), MoveGate.stamp(c))
                Log.i(TAG, "the old app's model: ${if (take) "taken over where it passed, " else ""}its copy deleted")
                true
            } catch (e: CancellationException) {
                throw e
            } catch (e: OldDataException) {
                Log.w(TAG, "the old app's model stays for now: read-${e.reason}")
                false
            } catch (_: IOException) {
                Log.w(TAG, "the old app's model stays for now: disk")
                false
            } catch (_: JSONException) {
                Log.w(TAG, "the old app's model stays for now: shape")
                false
            }
        }
    }

    private suspend fun takeOver(old: OldData, dir: File) {
        dir.mkdirs()
        for (file in rust { meaningDownloads(dir.path, "") }) {
            val key = keyOf(file.sha256)
            val size = (old.ask("cached", JSONObject().put("key", key)) as? Number)?.toLong() ?: continue
            // Not the model's size: not worth reading (the core would refuse it).
            if (size != file.size.toLong()) continue
            val tmp = File(dir, file.sha256 + ".part")
            try {
                var at = 0L
                tmp.outputStream().use { out ->
                    while (at < size) {
                        val part = old.ask("cachedPart", JSONObject().put("key", key).put("from", at)) as? String ?: throw OldDataException("shape")
                        val bytes = Base64.decode(part, Base64.DEFAULT)
                        if (bytes.isEmpty() || at + bytes.size > size) throw OldDataException("shape")
                        out.write(bytes)
                        at += bytes.size
                    }
                }
                try {
                    rust { meaningKeepDownload(dir.path, tmp.path, file.sha256) }
                } catch (e: MeaningException) {
                    // Not the model's file after all: it's downloaded as usual.
                    Log.w(TAG, "the old app's model file was refused: ${e::class.simpleName}")
                }
            } finally {
                // Kept: renamed; refused: deleted by the core; cut off: deleted here.
                tmp.delete()
            }
        }
    }

    /** By itself, once: while charging and the phone is idle (the WebView loads on the main thread), with room on the disk. */
    fun enqueue(c: Context) {
        val constraints = Constraints.Builder().setRequiresCharging(true).setRequiresDeviceIdle(true).setRequiresStorageNotLow(true).build()
        val work = OneTimeWorkRequestBuilder<Work>().setConstraints(constraints).build()
        WorkManager.getInstance(c).enqueueUniqueWork(NAME, ExistingWorkPolicy.KEEP, work)
    }

    private const val NAME = "meaning-old-model"

    class Work(c: Context, params: WorkerParameters) : Worker(c, params) {
        override fun doWork(): Result {
            val c = applicationContext
            if (!DevStore.onNow(c, DevSwitches.Meaning)) return Result.success()
            CoreLibrary.load()
            val done = runBlocking { run(c, MeaningFiles.modelsDir(c), take = !MeaningFiles.lowRam(c)) }
            return if (done || runAttemptCount + 1 >= MAX_RUNS) Result.success() else Result.retry()
        }
    }

    private const val MAX_RUNS = 5
}
