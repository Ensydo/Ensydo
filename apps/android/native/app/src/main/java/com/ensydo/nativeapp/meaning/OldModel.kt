package com.ensydo.nativeapp.meaning

import android.content.Context
import android.util.Log
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.ensydo.nativeapp.core.MoveGate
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
import org.json.JSONObject

/**
 * The model the Capacitor app downloaded for search by meaning (rOhEQvBu), kept in its WebView's
 * Cache Storage, the cache `ensydo-model` under `https://localhost`
 * (`app_webview/Default/Service Worker/CacheStorage/…`), ~124 MB with ONNX Runtime's WASM. This
 * app's model is other files (ONNX Runtime's `.ort` format and a compact tokenizer: other SHA-256,
 * the core's `meaning/model.rs`), so nothing of it is taken over: it's only deleted, so the space
 * isn't held for nothing.
 *
 * Once per move (again only when the old app ran since: somebody went back to it and returned),
 * in the background through WorkManager ([enqueue]): the move's page that can delete ([OldPage]
 * with forget.js) is opened for this one question, `dropCache` for exactly that cache, and nothing
 * else is asked of it. Public files only: nothing of the user's is in that cache.
 */
object OldModel {
    private const val TAG = "EnsydoMeaning"

    /** The old app's cache (apps/web model.ts `MODEL_CACHE`; forget.js deletes no other). */
    const val CACHE = "ensydo-model"

    private val one = Mutex()

    private fun marker(c: Context) = File(MoveGate.dir(c), "old-model")

    /** Whether there's an old app's data whose model hasn't been seen to (or the old app ran again since). */
    fun due(c: Context): Boolean {
        if (!MoveGate.hasOldData(c) || !MoveGate.settled(c)) return false
        val m = marker(c)
        return !m.exists() || MoveGate.ranSince(c, runCatching { m.readText() }.getOrDefault(""))
    }

    /**
     * Deletes the old app's cache of the model. True once it's done (or there was nothing to do);
     * false: tried again later. Blocking: off the main thread.
     */
    internal suspend fun run(
        c: Context,
        open: suspend (suspend (OldData) -> Unit) -> Unit = { use -> OldPage.open(c, forget = true, use = use) },
    ): Boolean = withContext(Dispatchers.IO) {
        one.withLock {
            if (!due(c)) return@withLock true
            try {
                // The one question the page that can delete is opened for.
                open { old -> old.ask("dropCache", JSONObject().put("cache", CACHE)) }
                MoveGate.note(marker(c), MoveGate.stamp(c))
                Log.i(TAG, "the old app's model: its copy deleted")
                true
            } catch (e: CancellationException) {
                throw e
            } catch (e: OldDataException) {
                Log.w(TAG, "the old app's model stays for now: read-${e.reason}")
                false
            } catch (_: IOException) {
                Log.w(TAG, "the old app's model stays for now: disk")
                false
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
            val done = runBlocking { run(c) }
            return if (done || runAttemptCount + 1 >= MAX_RUNS) Result.success() else Result.retry()
        }
    }

    private const val MAX_RUNS = 5
}
