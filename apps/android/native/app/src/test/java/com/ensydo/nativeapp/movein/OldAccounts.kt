package com.ensydo.nativeapp.movein

import android.app.Application
import android.util.Base64
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.shared.Vault
import java.io.File
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.MoveIn
import uniffi.ensydo_core_uniffi.SqliteStore
import uniffi.ensydo_core_uniffi.newStorageKey

internal fun b(bytes: ByteArray) = JSONObject().put("\$b", Base64.encodeToString(bytes, Base64.NO_WRAP))

internal fun row(id: String, title: String, dirty: Boolean = false, ts: String? = null) = JSONObject()
    .put("id", id).put("spaceId", "L").put("keyId", "L:1").put("seq", 7).put("rev", 3).put("dirty", dirty)
    .put("payload", JSONObject().put("type", "item").put("schema", 4).put("ts", JSONObject().put("title", ts)).put("fields", JSONObject().put("title", title)))
    .put("synced", JSONObject.NULL).put("pending", JSONObject.NULL)

/** A device binding as an account has one: the core makes it for a scratch store. */
internal fun binding(app: Application, user: String, master: String): Pair<String, String> {
    val f = File(app.cacheDir, "scratch-${System.nanoTime()}.db")
    val key = newStorageKey(DeviceKeys.random32())
    MoveIn.open(f.path, key, DeviceKeys.random32(), user).use { it.bindLocal(user, master, null); it.finish() }
    return SqliteStore.open(f.path, key, DeviceKeys.random32()).use { meta(it, "sealedMasterKey")!! to meta(it, "sessionKeyCopy")!! }
}

internal fun ask(store: SqliteStore, op: JSONObject) = JSONObject(store.answer(op.put("effect", "storage").toString(), ByteArray(0)).json)

internal fun meta(store: SqliteStore, key: String): String? =
    ask(store, JSONObject().put("op", "getMeta").put("key", key)).let { if (it.isNull("value")) null else it.getString("value") }

internal fun titles(store: SqliteStore): Map<String, String> =
    ask(store, JSONObject().put("op", "all")).getJSONArray("records").let { all ->
        (0 until all.length()).map { all.getJSONObject(it) }.associate { it.getString("id") to it.getJSONObject("payload").getJSONObject("fields").getString("title") }
    }

internal fun newKey() = Base64.encodeToString(DeviceKeys.random32(), Base64.NO_WRAP)

/** Signed in, wrapped by the Keystore, with a change no server has. */
internal fun oldAccount(app: Application, master: String): FakeOldData {
    val (sealed, copy) = binding(app, "u1", master)
    return FakeOldData().apply {
        local["ensydo:me"] = """{"id":"u1","email":null}"""
        local["ensydo:me-private"] = """{"email":"ada@example.org"}"""
        local["ensydo:server"] = "https://ensydo.example.org"
        local["ensydo:token-ks"] = Vault.seal("the-token")
        // Left from before the token was wrapped: not the one.
        local["ensydo:token"] = "an-older-token"
        table("ensydo-u1", "records", listOf(row("a", "Synced"), row("b", "Not synced 🎉", dirty = true), row("c", "Third"), row("d", "4"), row("e", "5")))
        meta(
            "ensydo-u1",
            "localKey" to Vault.seal(newStorageKey(DeviceKeys.random32())),
            "sealedMasterKey" to Vault.seal(sealed),
            "sessionKeyCopy" to Vault.seal(copy),
            "cursors" to """{"L":7}""",
            "clock" to "sealed-clock",
            "payloadSchema" to "4",
        )
        table(
            "ensydo-u1", "files",
            listOf(
                JSONObject().put("id", "cached").put("data", b(ByteArray(10))).put("at", 1),
                JSONObject().put("id", "kept").put("data", b(ByteArray(1000) { it.toByte() })).put("at", 1).put("keep", true),
            ),
        )
    }
}

internal fun oldProfile(master: String, known: Boolean = true) = FakeOldData().apply {
    local["ensydo:me"] = """{"id":"p1","local":true,"email":null}"""
    table("ensydo-p1", "records", listOf(row("a", "Only here", dirty = true)))
    meta(
        "ensydo-p1",
        "localKey" to newStorageKey(DeviceKeys.random32()),
        "localKeys" to JSONObject().put("masterKey", if (known) Vault.seal(master) else master).put("recovery", JSONObject().put("salt", "s")).put("recoveryKnown", known).toString(),
        "payloadSchema" to "4",
    )
    table("ensydo-p1", "files", listOf(JSONObject().put("id", "f1").put("data", b(byteArrayOf(1, 2, 3))).put("at", 1)))
}
