package com.ensydo.nativeapp.movein

import android.app.Application
import android.util.Base64
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.MoveOpenException
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.Transfers
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.shared.Vault
import java.io.File
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import uniffi.ensydo_core_uniffi.MoveIn
import uniffi.ensydo_core_uniffi.SqliteStore
import uniffi.ensydo_core_uniffi.newStorageKey

/** The Capacitor app's data moved into this app's store (s0w7UGSM), through the real Rust core. */
@RunWith(RobolectricTestRunner::class)
class MoverTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val db = File(app.noBackupFilesDir, AppViewModel.DB)

    @Before
    fun oldApp() {
        assumeTrue(RealCore.available)
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        MoveGate.forget()
        File(app.dataDir, "app_webview").mkdirs()
    }

    @After
    fun noKey() {
        Vault.testKey = null
        MoveGate.forget()
    }

    private class Stop : Error()

    private fun mover(old: OldData, free: () -> Long = { Long.MAX_VALUE }, step: (String) -> Unit = {}) =
        Mover(app, { use -> use(old) }, free, step)

    private fun move(old: OldData) = runBlocking { mover(old).run() }

    private fun b(bytes: ByteArray) = JSONObject().put("\$b", Base64.encodeToString(bytes, Base64.NO_WRAP))

    private fun row(id: String, title: String, dirty: Boolean = false) = JSONObject()
        .put("id", id).put("spaceId", "L").put("keyId", "L:1").put("seq", 7).put("rev", 3).put("dirty", dirty)
        .put("payload", JSONObject().put("type", "item").put("schema", 4).put("ts", JSONObject()).put("fields", JSONObject().put("title", title)))
        .put("synced", JSONObject.NULL).put("pending", JSONObject.NULL)

    /** A device binding as an account has one: the core makes it for a scratch store. */
    private fun binding(user: String, master: String): Pair<String, String> {
        val f = File(app.cacheDir, "scratch-${System.nanoTime()}.db")
        val key = newStorageKey(DeviceKeys.random32())
        MoveIn.open(f.path, key, DeviceKeys.random32()).use { it.bindLocal(user, master, null); it.finish() }
        return SqliteStore.open(f.path, key, DeviceKeys.random32()).use { meta(it, "sealedMasterKey")!! to meta(it, "sessionKeyCopy")!! }
    }

    private fun ask(store: SqliteStore, op: JSONObject) = JSONObject(store.answer(op.put("effect", "storage").toString(), ByteArray(0)).json)

    private fun meta(store: SqliteStore, key: String): String? =
        ask(store, JSONObject().put("op", "getMeta").put("key", key)).let { if (it.isNull("value")) null else it.getString("value") }

    private fun titles(store: SqliteStore): Map<String, String> =
        ask(store, JSONObject().put("op", "all")).getJSONArray("records").let { all ->
            (0 until all.length()).map { all.getJSONObject(it) }.associate { it.getString("id") to it.getJSONObject("payload").getJSONObject("fields").getString("title") }
        }

    /** The app's own store after the move, opened as the app does. */
    private fun <T> moved(use: (SqliteStore) -> T): T =
        SqliteStore.open(db.path, DeviceKeys(app).storageKey(db), DeviceKeys.random32()).use(use)

    private val master = newKey()
    private fun newKey() = Base64.encodeToString(DeviceKeys.random32(), Base64.NO_WRAP)

    /** Signed in, wrapped by the Keystore, with a change no server has. */
    private fun account(): FakeOldData {
        val (sealed, copy) = binding("u1", master)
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

    private fun localProfile(known: Boolean = true) = FakeOldData().apply {
        local["ensydo:me"] = """{"id":"p1","local":true,"email":null}"""
        table("ensydo-p1", "records", listOf(row("a", "Only here", dirty = true)))
        meta(
            "ensydo-p1",
            "localKey" to newStorageKey(DeviceKeys.random32()),
            "localKeys" to JSONObject().put("masterKey", if (known) Vault.seal(master) else master).put("recovery", JSONObject().put("salt", "s")).put("recoveryKnown", known).toString(),
        )
        table("ensydo-p1", "files", listOf(JSONObject().put("id", "f1").put("data", b(byteArrayOf(1, 2, 3))).put("at", 1)))
    }

    @Test
    fun anAccountOpensAsItWasWithWhatWasntSynced() {
        val old = account()
        assertEquals(Moved.Done(0), move(old))
        assertEquals(Session("https://ensydo.example.org", "ada@example.org", "u1", "the-token"), DeviceKeys(app).session())
        moved { s ->
            assertEquals(mapOf("a" to "Synced", "b" to "Not synced 🎉", "c" to "Third", "d" to "4", "e" to "5"), titles(s))
            val dirty = ask(s, JSONObject().put("op", "dirty")).getJSONArray("records")
            assertEquals(listOf("b"), (0 until dirty.length()).map { dirty.getJSONObject(it).getString("id") })
            assertEquals("""{"L":7}""", meta(s, "cursors"))
            assertFalse(meta(s, "sealedMasterKey").isNullOrEmpty())
            assertNull(meta(s, "localKey"))
        }
        // Its kept attachment, but not the cache.
        val kept = Transfers.keptOf(app)
        assertArrayEquals(ByteArray(1000) { it.toByte() }, File(kept, "kept.kept").readBytes())
        assertEquals(listOf("kept.kept"), kept.list()!!.toList())
    }

    @Test
    fun aProfileOnThisDeviceOnlyKeepsItsTasksAndFiles() {
        assertEquals(Moved.Done(0), move(localProfile()))
        assertEquals(Session("", "", "p1", "", local = true), DeviceKeys(app).session())
        moved { s ->
            assertEquals(mapOf("a" to "Only here"), titles(s))
            assertFalse(meta(s, "sealedMasterKey").isNullOrEmpty())
            assertEquals("s", JSONObject(meta(s, "localRecovery")!!).getString("salt"))
        }
        assertArrayEquals(byteArrayOf(1, 2, 3), File(Transfers.localOf(app), "f1.local").readBytes())
    }

    /** Its recovery key was never shown: the slot opens for nobody, and backups must not claim it does. */
    @Test
    fun aRecoveryKeyNobodySawIsntTakenOver() {
        assertEquals(Moved.Done(0), move(localProfile(known = false)))
        moved { assertNull(meta(it, "localRecovery")) }
    }

    /** The app killed after each step: nothing is open to anyone meanwhile, and the next start has everything. */
    @Test
    fun killedAnywhereTheNextStartHasEverything() {
        val steps = mutableListOf<String>()
        for (local in listOf(false, true)) {
            for (at in listOf("began", "written", "checked", "files", "key", "store", "session")) {
                clean()
                val old = if (local) localProfile() else account()
                assertThrows(Stop::class.java) { runBlocking { mover(old, step = { if (it == at) throw Stop() }).run() } }
                steps += at
                MoveGate.forget() // the process is gone
                val keys = DeviceKeys(app)
                assertNull("$at: signed in too early", keys.session())
                assertThrows(MoveOpenException::class.java) { keys.storageKey(db) }
                assertThrows(MoveOpenException::class.java) { keys.localProfile() }
                assertEquals(at, Moved.Done(0), move(old))
                assertEquals(at, if (local) 1 else 5, moved { titles(it).size })
                assertEquals(if (local) "p1" else "u1", keys.session()!!.userId)
            }
        }
        assertEquals(14, steps.size)
    }

    private fun clean() {
        for (f in listOf(app.noBackupFilesDir, Transfers.localOf(app), Transfers.keptOf(app))) f.listFiles()?.forEach { it.deleteRecursively() }
        MoveGate.forget()
    }

    /** Another store's journal beside the new one would be replayed into it. */
    @Test
    fun aLeftJournalIsGoneBeforeTheStoreIsInPlace() {
        for (s in listOf("-wal", "-shm", "-journal")) File(db.path + s).writeText("another's")
        assertEquals(Moved.Done(0), move(account()))
        for (s in listOf("-wal", "-shm", "-journal")) assertFalse(File(db.path + s).exists())
        assertEquals(5, moved { titles(it).size })
    }

    @Test
    fun aStoreOfThisAppsIsNeverWrittenOver() {
        MoveGate.settle(app)
        val own = DeviceKeys(app).localProfile()
        val key = DeviceKeys(app).storageKey(db)
        SqliteStore.open(db.path, key, DeviceKeys.random32()).close()
        // As if the marker had been lost, but not what it stood for.
        File(MoveGate.dir(app), "done").delete()
        MoveGate.forget()
        val old = account()
        assertEquals(Moved.Done(0), move(old))
        assertEquals(emptyList<String>(), old.asked)
        assertEquals(own, DeviceKeys(app).session())
        assertEquals(key, DeviceKeys(app).storageKey(db))
    }

    @Test
    fun aNewInstallationHasNothingToMove() {
        File(app.dataDir, "app_webview").deleteRecursively()
        assertTrue(MoveGate.settled(app))
        // Its own WebView makes the folder later.
        File(app.dataDir, "app_webview").mkdirs()
        MoveGate.forget()
        assertTrue(MoveGate.settled(app))
    }

    @Test
    fun nobodySignedInStartsAsNew() {
        assertEquals(Moved.Done(0), move(FakeOldData()))
        assertTrue(MoveGate.settled(app))
        assertNull(DeviceKeys(app).session())
        assertFalse(db.exists())
    }

    /** "Can't read" is never "nothing there". */
    @Test
    fun aPageThatFailsIsTriedAgain() {
        val old = account()
        for (op in listOf("about", "open", "rows", "keys", "row", "part")) {
            old.before = { o, _ -> if (o == op) throw OldDataException("renderer") }
            assertEquals(op, Moved.Failed("read-renderer"), move(old))
            assertFalse(op, MoveGate.settled(app))
            assertNull(DeviceKeys(app).session())
        }
        old.before = { _, _ -> }
        assertEquals(Moved.Done(0), move(old))
    }

    /** The second read finds what changed under the first. */
    @Test
    fun aSourceThatChangesMeanwhileIsntTaken() {
        val old = account()
        var reads = 0
        old.before = { op, q ->
            if (op == "rows" && q.getString("table") == "records" && q.isNull("after") && ++reads == 2) {
                old.table("ensydo-u1", "records", listOf(row("a", "Another"), row("b", "2"), row("c", "3"), row("d", "4"), row("e", "5")))
            }
        }
        assertEquals(Moved.Failed("store"), move(old))
        assertFalse(db.exists())
        old.before = { _, _ -> }
        assertEquals(Moved.Done(0), move(old))
        assertEquals("Another", moved { titles(it)["a"] })
    }

    @Test
    fun aNearlyFullPhoneIsSaidAndTriedAgain() {
        val old = account()
        assertEquals(Moved.NoSpace, runBlocking { mover(old, { Mover.RESERVE - 1 }).run() })
        assertFalse(db.exists())
        assertEquals(Moved.Done(0), move(old))
    }

    /** Another phone's files, or the Keystore reset: nothing is moved or taken for empty. */
    @Test
    fun aLostKeystoreKeyWaitsForThePerson() {
        val (account, local) = account() to localProfile()
        Vault.testKey = SecretKeySpec(ByteArray(32) { 8 }, "AES")
        assertEquals(Moved.Locked(local = false), move(account))
        assertEquals(Moved.Locked(local = true), move(local))
        assertFalse(MoveGate.settled(app))
        assertFalse(db.exists())
    }

    /** Failing for now isn't lost. */
    @Test
    fun aKeystoreThatFailsForNowIsTriedAgain() {
        val old = account()
        Vault.testKey = SecretKeySpec(ByteArray(5), "AES")
        assertTrue(move(old) is Moved.Failed)
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        assertEquals(Moved.Done(0), move(old))
    }

    /** Logged out by the server: its tasks are here for when it signs in again. */
    @Test
    fun withoutATokenTheStoreMovesAndNobodyIsSignedIn() {
        val old = account()
        old.local.keys.removeAll { "token" in it }
        assertEquals(Moved.Done(0), move(old))
        assertNull(DeviceKeys(app).session())
        assertEquals(5, moved { titles(it).size })
    }

    @Test
    fun rowsThatDontOpenAreCountedAndTheRestMoves() {
        val old = account()
        old.table("ensydo-u1", "records", listOf(row("a", "Good"), JSONObject().put("id", "x")))
        assertEquals(Moved.Done(1), move(old))
        moved {
            assertEquals(mapOf("a" to "Good"), titles(it))
            assertEquals("{}", meta(it, "cursors"))
        }
    }

    /** Nothing of the old app's is in a file here in the clear. */
    @Test
    fun nothingIsWrittenInTheClear() {
        val old = account()
        val storage = Vault.open(old.dbs["ensydo-u1"]!!["meta"]!!.first { it.getString("key") == "localKey" }.getString("value"))
        assertEquals(Moved.Done(0), move(old))
        val files = app.noBackupFilesDir.walk().filter { it.isFile }.toList()
        assertTrue(files.any { it.name == AppViewModel.DB })
        for (f in files) {
            val text = f.readBytes().toString(Charsets.ISO_8859_1)
            for (secret in listOf(storage, master, "the-token", "ada@example.org", "Synced", "Not synced")) assertFalse("${f.name} holds a secret or a title", secret in text)
        }
    }
}
