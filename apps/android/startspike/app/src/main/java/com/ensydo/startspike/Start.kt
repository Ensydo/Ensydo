package com.ensydo.startspike

import android.content.Context
import android.os.Process
import android.os.SystemClock
import android.os.Trace
import android.util.Log
import androidx.compose.runtime.mutableStateOf
import org.json.JSONArray
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.SqliteStore
import java.io.File
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.concurrent.thread

/** One row of the first screen: what a list row draws. */
data class Row(val id: String, val title: String, val due: String?)

/**
 * The start's data path, begun in Application.onCreate on a thread of its own while the activity
 * and Compose come up: the storage key unwrapped by the Keystore, the Rust library loaded, the
 * store opened, the last view's records read and decoded. Each step is a trace section
 * (`spike.*`, bench/ reads them) and a time in the log (tag StartSpike), never content or keys.
 *
 * The mode (files/mode, SeedActivity writes it) picks what the first screen reads:
 * - `none`: no store, 500 made-up rows (what the UI alone costs)
 * - `load`: only the Keystore and the library, then made-up rows (what JNA and UniFFI cost)
 * - `list500`: the list's 500 tasks (`bySpace`: a list is a space), 10,000 others in the file
 * - `all`: every task of the account (`all`: a view across lists, Today or Upcoming, without an
 *   index to ask)
 * - `snapshot`: one sealed record holding the first screen's rows (written after each change)
 * - `jni500`: `list500` through one JNI call (jni/) instead of UniFFI and JNA
 */
object Start {
    const val TAG = "StartSpike"
    val rows = mutableStateOf<List<Row>?>(null)
    val times = LinkedHashMap<String, Long>()
    @Volatile var mode = "none"

    fun begin(context: Context) {
        val dir = context.filesDir
        mode = File(dir, "mode").takeIf { it.exists() }?.readText()?.trim() ?: "none"
        thread(name = "start-data") {
            val got = try {
                load(dir)
            } catch (e: Throwable) {
                // run-bench.sh fails the run on this line, so an empty start isn't counted as fast
                Log.e(TAG, "the start's data failed: ${e.javaClass.simpleName}: ${e.message}")
                emptyList()
            }
            mark("data")
            rows.value = got
        }
    }

    private fun load(dir: File): List<Row> {
        if (mode == "none") return made(500)
        val key = step("keystore") { unwrap(File(dir, "key.sealed").readBytes()) }
        if (mode == "jni500") {
            step("dlopen") { System.loadLibrary("ensydo_startspike_jni") }
            val seed = step("seed") { ByteArray(32).also { SecureRandom().nextBytes(it) } }
            val op = JSONObject().put("effect", "storage").put("op", "bySpace").put("spaceId", Seed.LIST)
            val answer = step("query") { Jni.read(File(dir, "store.db").path, key, seed, op.toString()) }
            return step("decode") { decode(answer) }
        }
        // The library: JNA's own native part, then ours, then UniFFI's checks of every function.
        step("libload") { Lib.load() }
        if (mode == "load") return made(500)
        val seed = step("seed") { ByteArray(32).also { SecureRandom().nextBytes(it) } }
        val store = step("open") { SqliteStore.open(File(dir, "store.db").path, key, seed) }
        try {
            val answer = step("query") { store.answer(query().toString(), ByteArray(0)).json }
            return step("decode") { decode(answer) }
        } finally {
            store.close()
        }
    }

    private fun query(): JSONObject {
        val op = JSONObject().put("effect", "storage")
        return when (mode) {
            "list500" -> op.put("op", "bySpace").put("spaceId", Seed.LIST)
            "all" -> op.put("op", "all")
            "snapshot" -> op.put("op", "getMany").put("ids", JSONArray().put(Seed.SNAPSHOT))
            else -> error("no mode $mode")
        }
    }

    private fun decode(json: String): List<Row> {
        val answer = JSONObject(json)
        answer.optString("error").takeIf { it.isNotEmpty() }?.let { error("the store: $it") }
        val records = answer.getJSONArray("records")
        val out = ArrayList<Row>(records.length())
        for (i in 0 until records.length()) {
            val record = records.optJSONObject(i) ?: continue
            val payload = record.optJSONObject("payload") ?: continue
            if (payload.optString("type") == "snapshot") {
                val snap = payload.getJSONArray("rows")
                for (j in 0 until snap.length()) {
                    val r = snap.getJSONObject(j)
                    out += Row(r.getString("id"), r.getString("title"), r.optString("due").ifEmpty { null })
                }
                continue
            }
            val fields = payload.optJSONObject("fields") ?: continue
            if (fields.optString("done").isNotEmpty()) continue
            out += Row(record.getString("id"), fields.optString("title"), fields.optString("start").ifEmpty { null })
        }
        return out
    }

    private fun made(n: Int) = List(n) { Row("t$it", "Task $it", null) }

    /** The storage key as stored (base64), opened by the Keystore as the app's Vault.open does */
    private fun unwrap(sealed: ByteArray): String {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val key = store.getKey(Seed.ALIAS, null) as SecretKey
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, sealed, 0, 12))
        return String(cipher.doFinal(sealed, 12, sealed.size - 12))
    }

    private inline fun <T> step(name: String, f: () -> T): T {
        Trace.beginSection("spike.$name")
        try {
            return f()
        } finally {
            Trace.endSection()
            mark(name)
        }
    }

    /** The frame with the list has left the render thread (bench/ waits for this line) */
    fun frameOut() {
        Log.i(TAG, "the list's frame is out")
    }

    fun mark(name: String) {
        synchronized(times) { times[name] = SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime() }
    }

    fun report() {
        Log.i(TAG, "mode $mode: " + synchronized(times) { times.entries.joinToString(" · ") { "${it.key} ${it.value}" } } +
            " (ms after the process started)")
    }
}
