package com.ensydo.nativeapp.movein

import android.app.Application
import android.content.Context
import android.content.ContextWrapper
import android.system.ErrnoException
import android.system.OsConstants
import android.util.Base64
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.KeptDrafts
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.LocalMoves
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.MoveOpenException
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.Transfers
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.ui.account.RecoveryUnsaved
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
        MoveGate.successor = { true }
        File(app.dataDir, "app_webview").mkdirs()
    }

    @After
    fun noKey() {
        Vault.testKey = null
        MoveGate.forget()
        MoveGate.successor = { false }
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
        MoveIn.open(f.path, key, DeviceKeys.random32(), user).use { it.bindLocal(user, master, null); it.finish() }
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

    private fun localProfile(known: Boolean = true) = FakeOldData().apply {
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
        // How the old data was then: should the old app ever run on it again, that shows.
        val done = JSONObject(File(MoveGate.dir(app), "done").readText())
        assertEquals("u1", done.getString("owner"))
        assertEquals("https://ensydo.example.org", done.getString("server"))
        assertEquals("https://ensydo.example.org", MoveGate.moved(app)!!.server)
        assertEquals("sealed-clock", done.getString("clock"))
        assertFalse(MoveGate.ranSince(app, done.getString("files")))
        File(app.filesDir, "native/snapshot.json").apply { parentFile!!.mkdirs() }.writeText("[]")
        assertTrue(MoveGate.ranSince(app, done.getString("files")))
        // Its kept attachment, but not the cache.
        val kept = Transfers.heldOf(app)
        assertArrayEquals(ByteArray(1000) { it.toByte() }, File(kept, "kept.kept").readBytes())
        assertEquals(listOf("kept.kept"), kept.list()!!.toList())
        assertEquals(File(kept, "kept.kept"), Transfers.copyOf(app, "kept.kept"))
    }

    @Test
    fun aProfileOnThisDeviceOnlyKeepsItsTasksAndFiles() {
        assertEquals(Moved.Done(0), move(localProfile()))
        assertEquals(Session("", "", "p1", "", local = true), DeviceKeys(app).session())
        assertEquals("p1" to null, MoveGate.moved(app)!!.let { it.owner to it.server })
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
            for (at in listOf("began", "written", "leftovers", "checked", "files", "key", "store", "way-back", "session")) {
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
        assertEquals(18, steps.size)
    }

    private fun clean() {
        for (f in listOf(app.noBackupFilesDir, Transfers.localOf(app), Transfers.heldOf(app))) f.listFiles()?.forEach { it.deleteRecursively() }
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

    /** Logged out after "Later" on the recovery key: Settings asks again once that account logs in here (434VYjvr). */
    // @feature:backup.recovery-key
    @Test
    fun aKeyNeverSavedIsStillAskedForAfterALogOut() {
        val old = FakeOldData()
        old.local["ensydo:recovery-unsaved:u1"] = "1"
        assertEquals(Moved.Done(0), move(old))
        assertTrue(app.getSharedPreferences("ensydo", Context.MODE_PRIVATE).getBoolean(RecoveryUnsaved.KEY + "u1", false))
    }

    /** Tasks are there, and who they belong to is lost or broken: never "nothing to move". */
    @Test
    fun tasksWithoutAnOwnerArentNothing() {
        val old = account()
        for (me in listOf(null, "{broken", "{}", """{"id":5}""")) {
            if (me == null) old.local.remove("ensydo:me") else old.local["ensydo:me"] = me
            assertEquals(Moved.Locked(Moved.Way.None, Moved.Rest(entries = 5)), move(old))
            assertFalse(MoveGate.settled(app))
            assertFalse(db.exists())
        }
        // What only belongs to an account's helpers is nobody's tasks.
        val helpers = FakeOldData()
        for (d in listOf("ensydo-u1-ai", "ensydo-u1-meaning")) helpers.table(d, "rows", emptyList())
        assertEquals(Moved.Done(0), move(helpers))
    }

    /** Logged out of a profile on this phone only: its tasks are its only copy, and it opens again. */
    @Test
    fun aLocalProfileLoggedOutOfOpensAgain() {
        val old = localProfile()
        old.local["ensydo:local-left"] = old.local.remove("ensydo:me")!!
        assertEquals(Moved.Done(0), move(old))
        assertEquals(Session("", "", "p1", "", local = true), DeviceKeys(app).session())
        assertEquals(mapOf("a" to "Only here"), moved { titles(it) })
    }

    /** The test app beside the old one has no old data: its WebView's folder is its own (drawings). */
    @Test
    fun anotherAppIdNeverMoves() {
        MoveGate.successor = MoveGate::takesItsPlace
        // Whichever of the two this build is.
        val ids = { id: String -> object : ContextWrapper(app) { override fun getPackageName() = id } }
        assertTrue(MoveGate.hasOldData(ids("com.ensydo.app")))
        assertFalse(MoveGate.settled(ids("com.ensydo.app")))
        assertFalse(MoveGate.hasOldData(ids("com.ensydo.nativeapp")))
        assertTrue(MoveGate.settled(ids("com.ensydo.nativeapp")))
    }

    /** "Can't read" is never "nothing there". */
    @Test
    fun aPageThatFailsIsTriedAgain() {
        val old = account()
        for (op in listOf("about", "open", "rows", "keys", "row", "part")) {
            old.before = { o, _ -> if (o == op) throw OldDataException("renderer") }
            assertEquals(op, "read-renderer", (move(old) as Moved.Failed).reason)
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
        assertEquals("store", (move(old) as Moved.Failed).reason)
        assertFalse(db.exists())
        old.before = { _, _ -> }
        assertEquals(Moved.Done(0), move(old))
        assertEquals("Another", moved { titles(it)["a"] })
    }

    @Test
    fun aNearlyFullPhoneIsSaidAndTriedAgain() {
        val old = account()
        assertEquals(Moved.NoSpace, runBlocking { mover(old, { Mover.RESERVE - 1 }).run() })
        assertEquals("noSpace", MoveTrace.of(app, Moved.NoSpace).getJSONObject("moved").getString("end"))
        assertFalse(db.exists())
        assertEquals(Moved.Done(0), move(old))
    }

    /** Chromium deletes the localStorage it can't open, as on a full disk: then nothing says whose the tasks are. */
    @Test
    fun aFullPhonesOldDataIsntEvenOpened() {
        val old = account()
        var opened = false
        // Even where the phone says there's room.
        val full = Mover(app, { use -> OldPage.open(app, room = { false }) { opened = true; use(old) } }, { Long.MAX_VALUE })
        assertEquals(Moved.NoSpace, runBlocking { full.run() })
        assertThrows(Full::class.java) { runBlocking { full.copy() } }
        assertFalse(opened)
        assertFalse(MoveGate.settled(app))
        assertEquals(Moved.Done(0), move(old))
    }

    @Test
    fun whatATryLeftMakesRoomForTheNext() {
        val old = account()
        val left = File(MoveGate.dir(app).apply { mkdirs() }, AppViewModel.DB).apply { writeText("half") }
        val next = Mover(app, { use -> if (left.exists()) throw OldDataException(OldPage.NO_ROOM) else use(old) }, { Long.MAX_VALUE })
        assertEquals(Moved.Done(0), runBlocking { next.run() })
    }

    @Test
    fun theRoomIsTried() {
        val dir = app.noBackupFilesDir
        val fails = { errno: Int -> OldPage.hasRoom(dir) { throw ErrnoException("posix_fallocate", errno) } }
        assertTrue(OldPage.hasRoom(dir) {})
        assertFalse(fails(OsConstants.ENOSPC))
        assertTrue(fails(OsConstants.EOPNOTSUPP))
        assertFalse(File(dir, "room").exists())
    }

    /** Another phone's files, or the Keystore reset: nothing is moved or taken for empty. */
    @Test
    fun aLostKeystoreKeyWaitsForThePerson() {
        val (account, local) = account() to localProfile()
        Vault.testKey = SecretKeySpec(ByteArray(32) { 8 }, "AES")
        // No master key opens a copy of the storage key that isn't there; the account's server has the rest.
        assertEquals(Moved.Locked(Moved.Way.None, Moved.Rest("u1", server = SERVER, entries = 5)), move(account))
        assertEquals(Moved.Locked(Moved.Way.RecoveryKey, Moved.Rest("p1", local = true, entries = 1)), move(local))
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
        moved {
            assertEquals(5, titles(it).size)
            // Nobody else signs in over them (the core refuses: `a_store_owned_by_another_user…`).
            assertEquals("u1", meta(it, "storeOwner"))
        }
    }

    /** The app would take records without it for ones it can't read any more, and remove them all. */
    @Test
    fun recordsWhoseSchemaDoesntOpenArentMoved() {
        val old = localProfile()
        old.dbs["ensydo-p1"]!!["meta"]!!.first { it.getString("key") == "payloadSchema" }.put("value", "lk1:AAAA")
        assertEquals("store", (move(old) as Moved.Failed).reason)
        assertFalse(MoveGate.settled(app))
        assertFalse(db.exists())
    }

    /** A deletion for good that no server has heard of is lost with its value; a position is found again. */
    @Test
    fun aValueWithWorkInItThatDoesntOpenIsCounted() {
        val old = account()
        val lost = listOf("purges", "clock").map { JSONObject().put("key", it).put("value", "lk1:AAAA") }
        old.table("ensydo-u1", "meta", old.dbs["ensydo-u1"]!!["meta"]!! + lost)
        assertEquals(Moved.Done(1), move(old))
        moved { assertEquals(5, titles(it).size) }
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
        // Known after the process ended, and said until they've seen it; the count stays.
        MoveGate.forget()
        assertTrue(MoveGate.settled(app))
        assertTrue(MoveGate.untold(app))
        assertEquals(Moved.Done(1), move(old))
        MoveGate.hear(app)
        MoveGate.forget()
        assertFalse(MoveGate.untold(app))
        assertEquals(1, MoveGate.unreadable(app))
    }

    /** Sealed rows and no key that opens them: never a new, empty store taken for the old one. */
    @Test
    fun aStoreThatMostlyDoesntOpenWaitsForThePerson() {
        val old = account()
        old.table("ensydo-u1", "records", listOf(row("a", "Good"), JSONObject().put("id", "x"), JSONObject().put("id", "y")))
        assertEquals(Moved.Locked(Moved.Way.None, Moved.Rest("u1", server = SERVER, entries = 2, some = true)), move(old))
        assertFalse(MoveGate.settled(app))
        assertFalse(db.exists())
        assertNull(DeviceKeys(app).session())
        // They're told, and take what opens.
        assertEquals(Moved.Done(2), runBlocking { mover(old).run(anyway = true) })
        assertEquals(mapOf("a" to "Good"), moved { titles(it) })
        assertEquals("u1", DeviceKeys(app).session()!!.userId)
    }

    /** An account whose Keystore key is gone, on a phone that only a log-in opens it on. */
    private fun lockedOut(vararg change: Pair<String, String?>): FakeOldData {
        val old = account()
        val meta = old.dbs["ensydo-u1"]!!["meta"]!!.associate { it.getString("key") to it.getString("value") } +
            mapOf("localKey" to Vault.seal(STORAGE), "localKeyMk" to STORAGE_COPY) + change.toMap().filterValues { it != null }.mapValues { it.value!! }
        old.meta("ensydo-u1", *meta.map { it.key to it.value }.toTypedArray())
        Vault.testKey = SecretKeySpec(ByteArray(32) { 8 }, "AES")
        return old
    }

    private val rest = Moved.Rest("u1", server = SERVER, entries = 5)

    /** What [logIn] bound the store to. */
    private var bound: Pair<String, String>? = null

    /** The app's own log-in (AppViewModel.signedIn), as far as it goes before the old data comes. */
    private fun logIn(master: String = MASTER, records: String? = null): Session {
        val (sealed, copy) = binding("u1", master).also { bound = it }
        MoveIn.open(db.path, DeviceKeys(app).storageKey(db), DeviceKeys.random32(), "u1").use {
            assertTrue(it.bind("u1", sealed, copy))
            if (records != null) {
                it.meta("""[{"key":"payloadSchema","value":"4"}]""")
                it.records(records)
                it.checkRecords(records)
            }
            it.finish()
        }
        val session = Session(SERVER, "ada@example.org", "u1", "new-token")
        assertTrue(MoveGate.waitsFor(app, session))
        MoveGate.comeBack(app)
        assertTrue("without the session it only waits", MoveGate.settled(app))
        DeviceKeys(app).saveMovedSession(session)
        assertFalse(MoveGate.settled(app))
        assertNull(DeviceKeys(app).session())
        return session
    }

    private fun markers() = MoveGate.dir(app).list().orEmpty().toSet()

    private fun waiting(old: FakeOldData, other: String? = null) {
        assertEquals(Moved.Locked(Moved.Way.SignIn, rest.copy(other = other)), move(old))
        assertFalse(MoveGate.settled(app))
        runBlocking { mover(old).waitForLogin(rest) }
        assertTrue(MoveGate.settled(app))
        assertNull(DeviceKeys(app).session())
    }

    /** The phone lost its key: after the log-in everything is there, what no server has too. */
    @Test
    fun aLogInBringsTheOldDataAlong() {
        val old = lockedOut()
        waiting(old)
        val key = DeviceKeys(app).storageKey(db)
        // What this app has of its own meanwhile stays.
        val draft = File(app.noBackupFilesDir, KeptDrafts.FILE).apply { writeText("mine") }
        val profile = File(app.noBackupFilesDir, "device/local-move").apply { writeText("a profile's tasks") }
        val session = logIn()
        assertEquals(Moved.Done(0), move(old))
        assertTrue(MoveGate.settled(app))
        assertEquals(session, DeviceKeys(app).session())
        assertEquals("the store's key isn't replaced", key, DeviceKeys(app).storageKey(db))
        moved {
            assertEquals(setOf("a", "b", "c", "d", "e"), titles(it).keys)
            assertEquals("Not synced 🎉", titles(it)["b"])
            assertFalse(meta(it, "sealedMasterKey").isNullOrEmpty())
            assertEquals("""{"L":7}""", meta(it, "cursors"))
        }
        assertEquals("mine", draft.readText())
        assertEquals("a profile's tasks", profile.readText())
        assertEquals(setOf("began", "done", "keep-u1"), markers())
    }

    /** The same ID at another address is another account; so is another ID, and a profile. */
    @Test
    fun onlyTheAccountItWaitsForGetsIt() {
        waiting(lockedOut())
        val ours = Session(SERVER, "", "u1", "t")
        assertTrue(MoveGate.waitsFor(app, ours))
        assertTrue(MoveGate.waitsFor(app, ours.copy(server = "HTTPS://Ensydo.example.org/")))
        assertTrue(MoveGate.waitsFor(app, ours.copy(server = "https://ensydo.example.org:443")))
        assertFalse(MoveGate.waitsFor(app, ours.copy(server = "https://other.example.org")))
        assertFalse(MoveGate.waitsFor(app, ours.copy(userId = "u2")))
        assertFalse(MoveGate.waitsFor(app, Session("", "", "u1", "", local = true)))
        // Someone else signs in: they have the app, and it goes on waiting.
        DeviceKeys(app).save(ours.copy(userId = "u2"))
        assertTrue(MoveGate.settled(app))
        assertEquals("u2", DeviceKeys(app).session()!!.userId)
        assertTrue(MoveGate.waitsFor(app, ours))
    }

    /** The account's keys are others now: a storage key beside the copy, in the clear, isn't taken for it. */
    @Test
    fun aMasterKeyThatDoesntOpenTheCopyImportsNothing() {
        for (plain in listOf(null, STORAGE)) {
            clean()
            Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
            val old = lockedOut()
            waiting(old)
            if (plain != null) old.meta("ensydo-u1", "localKey" to plain, "localKeyMk" to STORAGE_COPY)
            logIn(master = newKey())
            assertEquals(Moved.Locked(Moved.Way.None, rest), move(old))
            assertFalse(MoveGate.settled(app))
            // They go on without it, in the account they signed in to.
            runBlocking { mover(old).goOnWithout(rest) }
            assertTrue(MoveGate.settled(app))
            assertEquals("new-token", DeviceKeys(app).session()!!.token)
            assertEquals(5, MoveGate.leftOf(app, "u1"))
            assertEquals(emptyMap<String, String>(), moved { titles(it) })
            assertEquals(bound, moved { s -> meta(s, "sealedMasterKey") to meta(s, "sessionKeyCopy") })
        }
    }

    /** Killed after each step of the way back: the old data is whole, and the next start finishes. */
    @Test
    fun killedOnTheWayBackTheNextStartFinishes() {
        for (at in listOf("began", "written", "leftovers", "checked", "files", "store", "way-back")) {
            clean()
            Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
            val old = lockedOut()
            waiting(old)
            val session = logIn()
            val whole = old.dbs.toString()
            assertThrows(at, Stop::class.java) { runBlocking { mover(old, step = { if (it == at) throw Stop() }).run() } }
            MoveGate.forget()
            assertFalse(at, MoveGate.settled(app))
            assertNull(at, DeviceKeys(app).session())
            assertEquals(at, whole, old.dbs.toString())
            assertEquals(at, Moved.Done(0), move(old))
            assertEquals(at, session, DeviceKeys(app).session())
            assertEquals(at, 5, moved { titles(it).size })
        }
    }

    /** A profile left beside the account comes after the log-in too, killed after any step: once, and with the account's own whole. */
    @Test
    fun aLogInBringsTheProfileBesideItToo() {
        for (at in listOf("none", "left-read", "left-files", "left-kept", "left", "store", "way-back")) {
            clean()
            Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
            val old = lockedOut()
            old.local["ensydo:local-left"] = """{"id":"p1","local":true}"""
            val mine = row("mine", "Only here").put("spaceId", "p1").put("keyId", "master").put("seq", 0).put("dirty", true)
            mine.getJSONObject("payload").put("ts", JSONObject().put("title", "00000000100aadev2"))
            old.table("ensydo-p1", "records", listOf(mine))
            old.meta(
                "ensydo-p1",
                "localKey" to newStorageKey(DeviceKeys.random32()),
                "localKeys" to JSONObject().put("masterKey", Vault.seal(MASTER)).toString(),
                "payloadSchema" to "4",
            )
            waiting(old, other = "p1")
            assertFalse(at, DeviceKeys(app).localMoveFile.exists())
            val session = logIn()
            if (at != "none") {
                assertThrows(at, Stop::class.java) { runBlocking { mover(old, step = { if (it == at) throw Stop() }).run() } }
                MoveGate.forget()
                assertNull(at, DeviceKeys(app).session())
            }
            assertEquals(at, Moved.Done(0), move(old))
            assertEquals(at, session, DeviceKeys(app).session())
            assertEquals(at, 5, moved { titles(it).size })
            val kept = LocalMoves(DeviceKeys(app).localMoveFile).read()!!
            assertEquals(at, "p1", kept.userId)
            assertEquals(at, 1L, kept.counts.tasks)
            assertNull(at, kept.into)
        }
    }

    /** The log-in's store went before the old data came: they log in again, and it still waits. */
    @Test
    fun aLogInThatDidntHoldIsAskedForAgain() {
        val old = lockedOut()
        waiting(old)
        logIn()
        assertTrue(db.delete())
        assertEquals(Moved.Done(0), move(old))
        assertTrue(MoveGate.settled(app))
        assertNull(DeviceKeys(app).session())
        logIn()
        assertEquals(Moved.Done(0), move(old))
        assertEquals(5, moved { titles(it).size })
    }

    @Test
    fun aStoreWithATaskInItIsntReplaced() {
        val old = lockedOut()
        waiting(old)
        logIn(records = "[${row("mine", "Made here")}]")
        assertEquals(Moved.Locked(Moved.Way.None, rest), move(old))
        runBlocking { mover(old).goOnWithout(rest) }
        assertEquals(mapOf("mine" to "Made here"), moved { titles(it) })
    }

    /** The master key says it's the right key: what opens moves, the rest is counted, and a sync fetches it. */
    @Test
    fun mostlyBrokenRowsUnderAKeyThatsRightAreCounted() {
        val old = lockedOut()
        old.table("ensydo-u1", "records", listOf(row("a", "Good", dirty = true), JSONObject().put("id", "x"), JSONObject().put("id", "y")))
        val ended = move(old) as Moved.Locked
        assertEquals(Moved.Way.SignIn, ended.way)
        runBlocking { mover(old).waitForLogin(ended.rest) }
        logIn()
        assertEquals(Moved.Done(2), move(old))
        moved {
            assertEquals(mapOf("a" to "Good"), titles(it))
            assertEquals("{}", meta(it, "cursors"))
        }
        assertEquals(2, MoveGate.leftOf(app, "u1"))
    }

    /** A profile on this phone only, its Keystore key gone: its recovery key opens it, and no other. */
    @Test
    fun aRecoveryKeyOpensAProfile() {
        val old = localProfile()
        val kept = JSONObject().put("masterKey", Vault.seal(MASTER)).put("recovery", JSONObject(RECOVERY_SLOT)).put("recoveryKnown", true)
        old.dbs["ensydo-p1"]!!["meta"]!!.first { it.getString("key") == "localKeys" }.put("value", kept.toString())
        Vault.testKey = SecretKeySpec(ByteArray(32) { 8 }, "AES")
        val asked = Moved.Locked(Moved.Way.RecoveryKey, Moved.Rest("p1", local = true, entries = 1))
        assertEquals(asked, move(old))
        assertEquals(asked.copy(wrong = true), runBlocking { mover(old).run("ABCD-EFGH") })
        assertFalse(MoveGate.settled(app))
        assertFalse(db.exists())
        assertEquals(Moved.Done(0), runBlocking { mover(old).run(RECOVERY_KEY.lowercase()) })
        assertEquals(mapOf("a" to "Only here"), moved { titles(it) })
        assertEquals("p1", DeviceKeys(app).session()!!.userId)
        for (f in app.noBackupFilesDir.walk().filter { it.isFile }) assertFalse(f.name, RECOVERY_KEY in f.readBytes().toString(Charsets.ISO_8859_1))
    }

    /** The device's copy of the master key is broken: the tasks move, the app asks for the password. */
    @Test
    fun aBindingThatDoesntOpenIsLeftOut() {
        val old = account()
        val (_, another) = binding("u1", newKey())
        old.dbs["ensydo-u1"]!!["meta"]!!.first { it.getString("key") == "sessionKeyCopy" }.put("value", Vault.seal(another))
        assertEquals(Moved.Done(0), move(old))
        moved {
            assertEquals(5, titles(it).size)
            assertTrue(meta(it, "sealedMasterKey").isNullOrEmpty())
            assertEquals("u1", meta(it, "storeOwner"))
        }
    }

    /** It fails each time: they go on without, and nothing of a try cut short is taken for the app's own. */
    @Test
    fun goingOnAfterAFailureStartsAsNew() {
        for (at in listOf("began", "written", "leftovers", "checked", "files", "key", "store", "way-back", "session")) {
            clean()
            val old = account()
            assertThrows(at, Stop::class.java) { runBlocking { mover(old, step = { if (it == at) throw Stop() }).run() } }
            MoveGate.forget()
            old.before = { op, _ -> if (op == "rows") throw OldDataException("renderer") }
            val ended = move(old) as Moved.Failed
            assertEquals(at, "u1", ended.rest.owner)
            runBlocking { mover(old).goOnWithout(ended.rest) }
            assertTrue(at, MoveGate.settled(app))
            assertEquals(at, "u1" to "https://ensydo.example.org", MoveGate.moved(app)!!.let { it.owner to it.server })
            assertNull(at, DeviceKeys(app).session())
            assertFalse(at, db.exists())
            assertFalse(at, File(MoveGate.dir(app), AppViewModel.DB).exists())
            assertEquals(at, emptyList<String>(), Transfers.heldOf(app).list().orEmpty().toList())
            assertEquals(at, MoveGate.UNKNOWN, MoveGate.leftOf(app, "u1"))
            assertFalse(at, MoveGate.untold(app))
            // And it opens, for a profile of its own.
            DeviceKeys(app).localProfile()
            SqliteStore.open(db.path, DeviceKeys(app).storageKey(db), DeviceKeys.random32()).close()
        }
    }

    /** After a log-in what they signed in to stays theirs. */
    @Test
    fun goingOnAfterAFailedWayBackKeepsTheLogIn() {
        val old = lockedOut()
        waiting(old)
        val session = logIn()
        assertThrows(Stop::class.java) { runBlocking { mover(old, step = { if (it == "checked") throw Stop() }).run() } }
        MoveGate.forget()
        old.before = { _, _ -> throw OldDataException("renderer") }
        val ended = move(old) as Moved.Failed
        assertEquals("u1", ended.rest.owner)
        runBlocking { mover(old).goOnWithout(ended.rest) }
        assertTrue(MoveGate.settled(app))
        assertEquals(session, DeviceKeys(app).session())
        assertEquals(bound, moved { s -> meta(s, "sealedMasterKey") to meta(s, "sessionKeyCopy") })
        assertEquals(MoveGate.UNKNOWN, MoveGate.leftOf(app, "u1"))
        assertEquals(setOf("began", "done", "left", "told", "keep-u1"), markers())
    }

    /** What the app had typed and not stored comes along, page by page, for the core to write; what isn't its shape is counted. */
    @Test
    fun textThatWasntStoredYetComesAlong() {
        val old = account()
        val edit = JSONObject().put("id", "a").put("field", "title").put("from", "Synced").put("to", "Synced, typed on")
        old.local["ensydo:typed:ensydo-u1:one"] = "[$edit]"
        old.local["ensydo:typed:ensydo-u1:two"] = "[]"
        old.local["ensydo:typed:ensydo-u1:bad"] = """[{"id":"a","field":"due","from":"","to":""}]"""
        old.local["ensydo:typed:ensydo-u1:shut"] = "lk1:AAAA"
        old.local["ensydo:typed:ensydo-u12:one"] = "[$edit]"
        assertEquals(Moved.Done(2), move(old))
        val typed = org.json.JSONArray(moved { meta(it, "typedEdits") }!!)
        assertEquals(1, typed.length())
        assertEquals("Synced, typed on", typed.getJSONArray(0).getJSONObject(0).getString("to"))
        assertEquals(4, typed.getJSONArray(0).getJSONObject(0).length())
    }

    /** Killed while it noted whose the old data is: it asks again instead of waiting for nobody. */
    @Test
    fun aMarkerIsWholeOrNotThere() {
        val old = lockedOut()
        assertEquals(Moved.Locked(Moved.Way.SignIn, rest), move(old))
        File(MoveGate.dir(app).apply { mkdirs() }, "tmp-waiting").writeText("""{"user":"u""")
        MoveGate.forget()
        assertFalse(MoveGate.settled(app))
        assertEquals(Moved.Locked(Moved.Way.SignIn, rest), move(old))
        runBlocking { mover(old).waitForLogin(rest) }
        assertTrue(MoveGate.waitsFor(app, Session(SERVER, "", "u1", "t")))
    }

    /** What this app had of its own can't be read any more: noted again, and the move goes on. */
    @Test
    fun aBrokenListOfItsOwnIsNotedAgain() {
        val old = lockedOut()
        waiting(old)
        logIn()
        MoveGate.kept(app).writeText("[\"half")
        assertEquals(Moved.Done(0), move(old))
        assertEquals(5, moved { titles(it).size })
    }

    /** A full disk at the start of a new installation: the app opens all the same. */
    @Test
    fun aMarkerThatCantBeWrittenDoesntStopTheStart() {
        File(app.dataDir, "app_webview").deleteRecursively()
        MoveGate.dir(app).deleteRecursively()
        MoveGate.dir(app).writeText("in the way")
        assertTrue(MoveGate.settled(app))
        MoveGate.dir(app).delete()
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

    private companion object {
        const val SERVER = "https://ensydo.example.org"

        // Made by ensydo-kernel for these tests: a master key, a storage key and its copy under that
        // master key (meta `localKeyMk`), a recovery key and the master key's slot under it.
        const val MASTER = "y85zb02NmN/Kt5w5XxEHbVff4NtkpE0rE6nkJaHsD90="
        const val STORAGE = "yk85A2P5kDNDh7RZZwEbRZPKq0zkp5z/nn/rmndLsfQ="
        const val STORAGE_COPY = """{"nonce":"5dB95cT3FoTR1jeFlOlOkuNMZHi4dW0f","ciphertext":"ObyeJx8ks9hZbQIIl5RTFz5z79kUOKvWKO+9I/c6fPEB1N2WuTdgPN2llX/PuckP"}"""
        const val RECOVERY_KEY = "ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789"
        const val RECOVERY_SLOT = """{"nonce":"k9GRNO4NMSmjea8JfBKgTzzePJyhAEIM","ciphertext":"8MrUDTvjJHGWnioRC+7nLlSg955P9DZ5UuywbsFGsxNiO46WhItA/wL/dG3hHz8K","labels":2}"""
    }
}
