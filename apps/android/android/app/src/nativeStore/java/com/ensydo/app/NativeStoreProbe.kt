package com.ensydo.app

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Process
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.SqliteStore
import uniffi.ensydo_core_uniffi.uniffiEnsureInitialized
import java.io.File
import java.security.SecureRandom
import kotlin.concurrent.thread

/**
 * Developer builds with the Rust core only (fawPkq8d): built with -PensydoNative
 * (crates/dev/core-android.sh, app/build.gradle), never in a release. Opens the native store
 * (ensydo-store-sqlite through UniFFI) as the app starts, to measure what that costs a cold start
 * (apps/android/scripts/native-start.sh). The app's own storage is untouched: this store is a file
 * of its own with made-up tasks under a fresh key each start, nothing of the user's.
 *
 * Off unless the dev flag is on, the file files/native-store (holding "idle": 15 s after the start):
 *   adb shell run-as com.ensydo.app touch files/native-store
 *
 * A content provider so it runs before the first activity, as a store the app reads at start
 * would. The work is on its own thread; the main thread only checks the flag. It logs its
 * timings (tag NativeStore), never content or keys.
 */
class NativeStoreProbe : ContentProvider() {

    override fun onCreate(): Boolean {
        val dir = context?.filesDir ?: return true
        val flag = File(dir, "native-store")
        if (flag.exists()) thread(name = "native-store") {
            // "idle" in the flag: after the app has started (native-start.sh's latency pass);
            // else while it starts.
            if (flag.readText().trim() == "idle") Thread.sleep(IDLE_MS)
            probe(dir)
        }
        return true
    }

    private fun probe(dir: File) {
        val path = File(dir, "native-probe.db")
        for (suffix in listOf("", "-wal", "-shm")) File("$path$suffix").delete()
        val random = SecureRandom()
        val key = Base64.encodeToString(ByteArray(32).also { random.nextBytes(it) }, Base64.NO_WRAP)
        val seed = ByteArray(32).also { random.nextBytes(it) }
        try {
            val t0 = SystemClock.elapsedRealtime()
            // Loads the libraries (JNA, then libensydo_core_uniffi.so), which open would do first.
            uniffiEnsureInitialized()
            val loaded = SystemClock.elapsedRealtime()
            SqliteStore.open(path.path, key, seed).use { store ->
                val opened = SystemClock.elapsedRealtime()
                val rows = JSONArray((0 until TASKS).map {
                    JSONObject().put("baseRev", 0).put("baseSeq", 0).put("record", task(it))
                })
                val put = store.carry(storage("putIfUnchanged").put("rows", rows))
                val written = SystemClock.elapsedRealtime()
                val read = store.carry(storage("bySpace").put("spaceId", "s1"))
                val done = SystemClock.elapsedRealtime()
                Log.i(TAG, "load ${loaded - t0} ms, open ${opened - loaded} ms, " +
                    "write $TASKS ${written - opened} ms (${put.json.getString("answer")}; Rust ${put.ms} ms), " +
                    "read ${read.json.getJSONArray("records").length()} ${done - written} ms (Rust ${read.ms} ms), " +
                    "at ${done - Process.getStartElapsedRealtime()} ms after the process started")
            }
        } catch (e: Throwable) {
            // Errors too: a library missing for the phone's ABI (UnsatisfiedLinkError) would
            // otherwise take the app down at every start while the flag is on.
            Log.e(TAG, "the native store failed: ${e.javaClass.simpleName}")
        } finally {
            for (suffix in listOf("", "-wal", "-shm")) File("$path$suffix").delete()
        }
    }

    /** An answer and how long the Rust call took (the rest is Kotlin's JSON, both ways) */
    private class Carried(val json: JSONObject, val ms: Long)

    private fun SqliteStore.carry(effect: JSONObject): Carried {
        val text = effect.toString()
        val t0 = SystemClock.elapsedRealtime()
        val answer = answer(text, ByteArray(0))
        val ms = SystemClock.elapsedRealtime() - t0
        return Carried(JSONObject(answer.json), ms)
    }

    private fun storage(op: String) = JSONObject().put("effect", "storage").put("op", op)

    private fun task(i: Int) = JSONObject()
        .put("id", "probe-$i").put("spaceId", "s1").put("keyId", "s1:1")
        .put("payload", JSONObject().put("type", "item").put("schema", 4).put("t", "0000000070000dev1")
            .put("fields", JSONObject().put("title", "Task $i").put("order", "a$i")))
        .put("seq", 0).put("dirty", true).put("rev", 1)
        .put("synced", JSONObject.NULL).put("pending", JSONObject.NULL)

    override fun query(uri: Uri, projection: Array<String>?, selection: String?, selectionArgs: Array<String>?, sortOrder: String?): Cursor? = null
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<String>?): Int = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<String>?): Int = 0

    private companion object {
        const val TAG = "NativeStore"
        /** A list's worth of tasks, written and read back */
        const val TASKS = 500
        /** How long the "idle" probe waits for the app's start to be over */
        const val IDLE_MS = 15_000L
    }
}
