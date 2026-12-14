package com.ensydo.startspike

import android.app.Activity
import android.os.Bundle
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.SqliteStore
import java.io.File
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import kotlin.concurrent.thread

/**
 * The made-up account, written once per install: a Keystore key (as the app's Vault), a storage
 * key sealed by it (files/key.sealed), and the store (files/store.db) with [LISTS] lists of
 * [PER_LIST] tasks each, one of them the last view ([LIST]), and that view's first screen as one
 * record ([SNAPSHOT]). Also sets the mode the next starts read (extra `mode`; Start).
 *
 *   adb shell am start -W -n com.ensydo.startspike/.SeedActivity --es mode list500
 */
class SeedActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val dir = filesDir
        intent.getStringExtra("mode")?.let { File(dir, "mode").writeText(it) }
        thread {
            try {
                if (!File(dir, Seed.DONE).exists()) Seed.write(dir)
                Log.i(Start.TAG, "seeded")
            } catch (e: Throwable) {
                Log.e(Start.TAG, "seeding failed: ${e.javaClass.simpleName}: ${e.message}")
            }
            runOnUiThread { finish() }
        }
    }
}

object Seed {
    const val ALIAS = "spike-vault"
    const val LIST = "l00"
    const val SNAPSHOT = "snapshot:l00"
    const val DONE = "seeded-1"
    private const val LISTS = 21
    private const val PER_LIST = 500
    /** Rows of a phone's first screen and a bit more */
    private const val SNAPSHOT_ROWS = 60
    private val words = "call buy write plan check send book fix review clean pay order read update ask move".split(" ")

    fun write(dir: File) {
        val random = SecureRandom()
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        val vault = gen.generateKey()
        val key = Base64.encodeToString(ByteArray(32).also { random.nextBytes(it) }, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, vault) }
        File(dir, "key.sealed").writeBytes(cipher.iv + cipher.doFinal(key.toByteArray()))

        val path = File(dir, "store.db").path
        for (suffix in listOf("", "-wal", "-shm")) File("$path$suffix").delete()
        SqliteStore.open(path, key, ByteArray(32).also { random.nextBytes(it) }).use { store ->
            for (l in 0 until LISTS) {
                val space = "l%02d".format(l)
                val rows = JSONArray()
                rows.put(row(record(space, space, JSONObject().put("type", "list").put("schema", 4)
                    .put("t", "0000000070000dev1").put("fields", JSONObject().put("name", "List $l")))))
                for (i in 0 until PER_LIST) rows.put(row(record("$space-$i", space, task(i, random))))
                put(store, rows)
            }
            val snap = JSONArray()
            for (i in 0 until SNAPSHOT_ROWS) {
                snap.put(JSONObject().put("id", "$LIST-$i").put("title", title(i, random)).put("due", if (i % 3 == 0) "Tomorrow" else ""))
            }
            put(store, JSONArray().put(row(record(SNAPSHOT, "snapshots",
                JSONObject().put("type", "snapshot").put("schema", 4).put("t", "0000000070000dev1").put("rows", snap)))))
        }
        File(dir, DONE).writeText("")
    }

    private fun put(store: SqliteStore, rows: JSONArray) {
        val op = JSONObject().put("effect", "storage").put("op", "putIfUnchanged").put("rows", rows)
        val answer = JSONObject(store.answer(op.toString(), ByteArray(0)).json)
        check(answer.optString("answer") == "put") { "put: ${answer.optString("answer")}" }
    }

    private fun row(record: JSONObject) = JSONObject().put("baseRev", 0).put("baseSeq", 0).put("record", record)

    private fun record(id: String, space: String, payload: JSONObject) = JSONObject()
        .put("id", id).put("spaceId", space).put("keyId", "$space:1").put("payload", payload)
        .put("seq", 0).put("dirty", false).put("rev", 1).put("synced", JSONObject.NULL).put("pending", JSONObject.NULL)

    private fun title(i: Int, random: SecureRandom) =
        (0 until 3 + random.nextInt(5)).joinToString(" ") { words[random.nextInt(words.size)] }.replaceFirstChar { it.uppercase() } + " $i"

    /** A task shaped like a real one: a title, often a note, an order, sometimes a date, tags, a priority */
    private fun task(i: Int, random: SecureRandom): JSONObject {
        val fields = JSONObject().put("title", title(i, random)).put("order", "a%05d".format(i))
        if (random.nextInt(3) == 0) fields.put("notes", (0 until 25).joinToString(" ") { words[random.nextInt(words.size)] })
        if (random.nextInt(4) == 0) fields.put("start", "2026-12-%02d".format(1 + random.nextInt(28)))
        if (random.nextInt(5) == 0) fields.put("tags", JSONArray().put("work").put("home"))
        if (random.nextInt(6) == 0) fields.put("priority", 1 + random.nextInt(3))
        return JSONObject().put("type", "item").put("schema", 4).put("t", "0000000070000dev1").put("fields", fields)
    }
}
