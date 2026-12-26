package com.ensydo.nativeapp.movein

import android.app.Application
import android.net.Uri
import android.util.Base64
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.backup.BackupZip
import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.Transfers
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.shared.Vault
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.util.UUID
import java.util.zip.ZipFile
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import uniffi.ensydo_core_uniffi.SqliteStore
import uniffi.ensydo_core_uniffi.newStorageKey

/** "Save a copy" of a profile on this phone only that doesn't move (s0w7UGSM), through the real Rust core. */
// @feature:app.move-in
@RunWith(RobolectricTestRunner::class)
class OldSaveTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val folder = File(MoveGate.dir(app), "copy")
    private val id = UUID.randomUUID().toString()
    private val file = UUID.randomUUID().toString()
    private val uri = Uri.parse("content://picked.test/copy.zip")
    private val picked = ByteArrayOutputStream()

    @Before
    fun oldApp() {
        assumeTrue(RealCore.available)
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        MoveGate.forget()
        MoveGate.successor = { true }
        File(app.dataDir, "app_webview").mkdirs()
        shadowOf(app.contentResolver).registerOutputStream(uri, picked)
    }

    @After
    fun noKey() {
        Vault.testKey = null
        MoveGate.forget()
        MoveGate.successor = { false }
    }

    private fun mover(old: OldData, free: () -> Long = { Long.MAX_VALUE }) = Mover(app, { use -> use((old as? FakeOldData)?.reopen() ?: old) }, free) {}

    private fun row(id: String, title: String, attached: Boolean = false) = JSONObject()
        .put("id", id).put("spaceId", LIST).put("keyId", "$LIST:1").put("seq", 0).put("rev", 1).put("dirty", true)
        .put(
            "payload",
            JSONObject().put("type", "item").put("schema", 4).put("t", STAMP).put("ts", JSONObject().put("title", STAMP)).put(
                "fields",
                JSONObject().put("title", title).put("order", "a0").also {
                    val entry = JSONObject().put("name", "plan.pdf").put("type", "application/pdf").put("size", 3)
                        .put("key", LIST_KEY).put("addedAt", "2026-12-01T10:00:00.000Z")
                    if (attached) it.put("attachments", JSONObject().put(file, JSONObject().put("t", STAMP).put("fields", entry)))
                },
            ),
        )
        .put("synced", JSONObject.NULL).put("pending", JSONObject.NULL)

    /** The list they're in, and its key, sealed with the profile's. */
    private fun list() = listOf(
        row(LIST, "").apply { getJSONObject("payload").put("type", "list").put("ts", JSONObject().put("name", STAMP)).put("fields", JSONObject().put("name", "Home").put("order", "a0")) },
        row(RECORD, "").put("spaceId", id).put("keyId", "master")
            .put("payload", JSONObject().put("type", "key").put("schema", 4).put("spaceId", LIST).put("version", 1).put("key", LIST_KEY).put("t", STAMP)),
    )

    private fun profile(known: Boolean = true, rows: List<JSONObject> = listOf(row(A, "Buy milk", attached = true), row(B, "Call Ada"), row(C, "Third"))) = FakeOldData().apply {
        local["ensydo:me"] = """{"id":"$id","local":true,"email":null}"""
        table("ensydo-$id", "records", list() + rows)
        meta(
            "ensydo-$id",
            "localKey" to newStorageKey(DeviceKeys.random32()),
            "localKeys" to JSONObject().put("masterKey", Vault.seal(MASTER)).put("recovery", JSONObject(RECOVERY_SLOT)).put("recoveryKnown", known).toString(),
            "payloadSchema" to "4",
            "keyedIds" to "2",
        )
        val bytes = JSONObject().put("\$b", Base64.encodeToString(byteArrayOf(1, 2, 3), Base64.NO_WRAP))
        table("ensydo-$id", "files", listOf(JSONObject().put("id", file).put("data", bytes).put("at", 1)))
    }

    private fun copy(old: OldData, typed: String? = null) = runBlocking { mover(old).copy(typed) }

    /** The picked file on a clean device, with nothing but [key]: its tasks by title. */
    private fun opened(key: String): Set<String> {
        val dir = File(app.cacheDir, "clean-${UUID.randomUUID()}").apply { mkdirs() }
        val zip = File(dir, "picked.zip").apply { writeBytes(picked.toByteArray()) }
        BackupZip.read(zip, File(dir, "m.json"), File(dir, "r.msgpack"))
        val storage = newStorageKey(DeviceKeys.random32())
        val store = File(dir, "clean.db")
        val user = UUID.randomUUID().toString()
        BesideCore(app, store, storage, user, 30_000, Long.MAX_VALUE) { net ->
            Transfers(dir, File(dir, "kept"), net, File(dir, "local")) { null }
        }.use { core ->
            fun ask(event: JSONObject) = core.ask(event.put("now", RealCore.NOON).put("manifest", "m.json").put("records", "r.msgpack").put("recoveryKey", key)) { it as? AccountNote }
            assertEquals(AccountNote.BackupOpened, ask(JSONObject().put("feature", "account").put("event", "openBackup").put("userId", user)))
            core.ask(JSONObject().put("feature", "sync").put("event", "open").put("now", RealCore.NOON).put("userId", user)) { it }
            val restored = ask(JSONObject().put("feature", "account").put("event", "restoreBackup"))
            assertEquals("$restored", 0, (restored as AccountNote.Restored).skipped)
        }
        return SqliteStore.open(store.path, storage, DeviceKeys.random32()).use { s ->
            val all = JSONObject(s.answer(JSONObject().put("effect", "storage").put("op", "all").toString(), ByteArray(0)).json).getJSONArray("records")
            (0 until all.length()).map { all.getJSONObject(it).getJSONObject("payload") }.filter { it.getString("type") == "item" }
                .map { it.getJSONObject("fields").getString("title") }.toSet()
        }
    }

    private fun snapshot(old: FakeOldData) = old.local.toString() + old.dbs

    @Test
    fun theSavedFileOpensOnACleanDeviceWithOnlyItsRecoveryKey() {
        val old = profile()
        val before = snapshot(old)
        val save = copy(old)!!
        assertTrue(save.keyKnown())
        // Nothing on the disk is in the clear, nor a key.
        for (f in folder.walk().filter { it.isFile }) {
            val text = f.readBytes().toString(Charsets.ISO_8859_1)
            for (secret in listOf("Buy milk", "Call Ada", "plan.pdf", MASTER, LIST_KEY, RECOVERY_KEY)) assertFalse("${f.name} holds a secret or a title", secret in text)
        }
        assertEquals(0L, save.write(uri) {})
        save.close()
        assertFalse(folder.exists())
        val zipped = picked.toByteArray().toString(Charsets.ISO_8859_1)
        for (secret in listOf("Buy milk", "Call Ada", "plan.pdf", MASTER, LIST_KEY, RECOVERY_KEY)) assertFalse(secret in zipped)
        assertEquals(setOf("Buy milk", "Call Ada", "Third"), opened(RECOVERY_KEY))
        // Its attachment is in it, sealed as it was.
        val zip = File(app.cacheDir, "z.zip").apply { writeBytes(picked.toByteArray()) }
        ZipFile(zip).use { z ->
            val entry = z.entries().toList().single { it.name.startsWith("files/") }
            assertArrayEquals(byteArrayOf(1, 2, 3), z.getInputStream(entry).readBytes())
        }
        // A copy is never the move, nor a leave to delete.
        assertEquals(before, snapshot(old))
        assertFalse(MoveGate.settled(app))
        assertEquals(Moved.Done(0), runBlocking { mover(old).run() })
    }

    @Test
    fun aKeyNeverShownIsMadeAnewAndTypedAgainFirst() {
        val save = copy(profile(known = false))!!
        assertFalse(save.keyKnown())
        assertThrows(IOException::class.java) { save.write(uri) {} }
        assertEquals(0, picked.size())
        val key = save.newKey()
        assertNotNull(save.saveKey("ABCD"))
        assertNull(save.saveKey(key))
        assertEquals(0L, save.write(uri) {})
        save.close()
        assertEquals(setOf("Buy milk", "Call Ada", "Third"), opened(key))
    }

    /** The Keystore's key is gone: what they typed opens it; without that there's no copy, and nobody says there is. */
    @Test
    fun withTheKeystoreKeyLostTheRecoveryKeyMakesIt() {
        val old = profile()
        Vault.testKey = SecretKeySpec(ByteArray(32) { 8 }, "AES")
        assertNull(copy(old))
        assertNull(copy(old, "ABCD-EFGH"))
        assertFalse(folder.exists())
        copy(old, RECOVERY_KEY)!!.use { assertEquals(0L, it.write(uri) {}) }
        assertEquals(setOf("Buy milk", "Call Ada", "Third"), opened(RECOVERY_KEY))
    }

    @Test
    fun whatCantBeReadIsLeftOutAndCounted() {
        val old = profile()
        val db = "ensydo-$id"
        // One the WebView can't read, one that doesn't open, the attachment, and a comment being written.
        old.table(db, "records", old.dbs[db]!!["records"]!! + JSONObject().put("id", D).put("sealed", "lk1:AAAA"))
        old.broken += B
        old.table(db, "files", listOf(JSONObject().put("id", file).put("at", 1)))
        old.table(db, "drafts", listOf(JSONObject().put("key", "comment:$A").put("value", "lk1:AAAA")))
        copy(old)!!.use { assertEquals(4L, it.write(uri) {}) }
        assertEquals(setOf("Buy milk", "Third"), opened(RECOVERY_KEY))
    }

    /** A row the page doesn't outlive: every other one is in the copy, those after it too. */
    @Test
    fun aRowThatEndsThePageCostsOnlyItself() {
        val old = profile()
        old.deadly[B] = Int.MAX_VALUE
        copy(old)!!.use { assertEquals(1L, it.write(uri) {}) }
        assertEquals(setOf("Buy milk", "Third"), opened(RECOVERY_KEY))
    }

    @Test
    fun anAttachmentThatEndsThePageCostsOnlyItself() {
        val old = profile()
        val db = "ensydo-$id"
        // (The one the page dies over comes first.)
        val first = "00000000-0000-4000-8000-000000000000"
        old.table(db, "files", old.dbs[db]!!["files"]!! + JSONObject().put("id", first).put("data", JSONObject().put("\$b", "AQID")).put("at", 1))
        old.deadly[first] = Int.MAX_VALUE
        copy(old)!!.use { it.write(uri) {} }
        val zip = File(app.cacheDir, "files.zip").apply { writeBytes(picked.toByteArray()) }
        ZipFile(zip).use { z -> assertEquals(1, z.entries().toList().count { it.name.startsWith("files/") }) }
    }

    /** The phone's doing, not the row's: nothing is left out. */
    @Test
    fun aPageLostOnceCostsNothing() {
        val old = profile()
        old.deadly[B] = 2
        old.deadly[file] = 1
        copy(old)!!.use { assertEquals(0L, it.write(uri) {}) }
        assertEquals(setOf("Buy milk", "Call Ada", "Third"), opened(RECOVERY_KEY))
    }

    /** A page lost again and again: no copy, rather than one that looks whole. */
    @Test
    fun aPageThatNeverStaysMakesNoCopy() {
        val old = profile()
        for (key in listOf(A, B, C, LIST)) old.deadly[key] = Int.MAX_VALUE
        assertNull(copy(old))
        assertFalse(folder.exists())
        old.deadly.clear()
        old.before = { op, _ -> if (op == "about") throw OldDataException("renderer", lost = true) }
        assertNull(copy(old))
        assertFalse(folder.exists())
    }

    /** The lists' key doesn't open, so none of their tasks can go into the file: no empty copy. */
    @Test
    fun aCopyWithNoTaskInItIsNone() {
        val old = profile()
        old.broken += RECORD
        val save = copy(old)!!
        assertThrows(IOException::class.java) { save.write(uri) {} }
        save.close()
        assertEquals(0, picked.size())
    }

    @Test
    fun feedbackNotSentIsCounted() {
        val old = profile()
        old.local["ensydo:feedback-outbox"] = """[{"kind":"thread","id":"$D","text":"Hello"}]"""
        copy(old)!!.use { assertEquals(1L, it.write(uri) {}) }
    }

    /** Most of it doesn't open: that's a wrong key, no copy. */
    @Test
    fun aCopyOfNothingIsNone() {
        val old = profile(rows = listOf(A, B, C, D, E).map { JSONObject().put("id", it).put("sealed", "lk1:AAAA") })
        assertNull(copy(old))
        assertFalse(folder.exists())
    }

    @Test
    fun anAccountHasNone() {
        val old = profile()
        old.local["ensydo:me"] = """{"id":"$id","email":null}"""
        assertNull(copy(old))
        assertFalse(folder.exists())
    }

    @Test
    fun aFullPhoneIsSaidAndNothingStays() {
        assertThrows(Full::class.java) { runBlocking { mover(profile(), { Mover.RESERVE - 1 }).copy() } }
        assertFalse(folder.exists())
        val save = copy(profile())!!
        assertThrows(Full::class.java) { runBlocking { mover(profile(), { Mover.RESERVE - 1 }).write(save, uri) } }
        save.close()
        assertFalse(folder.exists())
        assertEquals(0, picked.size())
    }

    @Test
    fun aFileThatCantBeWrittenFailsAndNothingStays() {
        val bad = Uri.parse("content://picked.test/bad.zip")
        shadowOf(app.contentResolver).registerOutputStream(bad, object : OutputStream() {
            override fun write(b: Int) = throw IOException("gone")
        })
        val save = copy(profile())!!
        assertThrows(IOException::class.java) { save.write(bad) {} }
        // The same copy still goes elsewhere.
        assertEquals(0L, save.write(uri) {})
        save.close()
        assertFalse(folder.exists())
    }

    /** One at a time: a second try, or the next start's clearing, leaves an open one alone. */
    @Test
    fun anOpenCopyIsntClearedAndAKilledOnesIs() {
        val save = copy(profile())!!
        assertNull(copy(profile()))
        OldSave.clear(app)
        assertTrue(folder.exists())
        save.close()
        folder.mkdirs()
        File(folder, "copy.db").writeText("left by a killed process")
        OldSave.clear(app)
        assertFalse(folder.exists())
    }

    private companion object {
        const val STAMP = "00000000100aadev2"
        const val A = "11111111-1111-4111-8111-111111111111"
        const val B = "22222222-2222-4222-8222-222222222222"
        const val C = "33333333-3333-4333-8333-333333333333"
        const val E = "55555555-5555-4555-8555-555555555555"
        const val LIST = "66666666-6666-4666-8666-666666666666"

        /** The ID of the record in which a profile with [MASTER] keeps that list's key (the kernel's `record_ids::key`). */
        const val RECORD = "adcf9649-575d-83aa-c60b-e127637c9ad5"
        const val D = "44444444-4444-4444-8444-444444444444"

        // As MoverTest's: made by ensydo-kernel for these tests.
        const val MASTER = "y85zb02NmN/Kt5w5XxEHbVff4NtkpE0rE6nkJaHsD90="
        const val LIST_KEY = "yk85A2P5kDNDh7RZZwEbRZPKq0zkp5z/nn/rmndLsfQ="
        const val RECOVERY_KEY = "ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789"
        const val RECOVERY_SLOT = """{"nonce":"k9GRNO4NMSmjea8JfBKgTzzePJyhAEIM","ciphertext":"8MrUDTvjJHGWnioRC+7nLlSg955P9DZ5UuywbsFGsxNiO46WhItA/wL/dG3hHz8K","labels":2}"""
    }
}
