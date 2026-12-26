package com.ensydo.nativeapp.movein

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.core.Aside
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
import org.json.JSONArray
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
import uniffi.ensydo_core_uniffi.SqliteStore
import uniffi.ensydo_core_uniffi.newStorageKey

/** This app, an undo back to the Capacitor app, work in that, and this app again (s0w7UGSM), through the real Rust core. */
@RunWith(RobolectricTestRunner::class)
class MoveAgainTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val db = File(app.noBackupFilesDir, AppViewModel.DB)
    private val keys = DeviceKeys(app)
    private val master = newKey()

    @Before
    fun oldApp() {
        assumeTrue(RealCore.available)
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        MoveGate.successor = { true }
        clean()
    }

    @After
    fun noKey() {
        Vault.testKey = null
        MoveGate.forget()
        MoveGate.successor = { false }
    }

    private class Stop : Error()

    private fun mover(old: OldData, free: () -> Long = { Long.MAX_VALUE }, step: (String) -> Unit = {}) = Mover(app, { use -> use(old) }, free, step)

    private fun move(old: OldData, step: (String) -> Unit = {}) = runBlocking { mover(old, step = step).run() }

    private fun clean() {
        for (f in listOf(app.noBackupFilesDir, app.filesDir)) f.listFiles()?.forEach { it.deleteRecursively() }
        MoveGate.forget()
        File(app.dataDir, "app_webview").mkdirs()
    }

    private fun <T> store(use: (SqliteStore) -> T): T = SqliteStore.open(db.path, keys.keptKey()!!, DeviceKeys.random32()).use(use)

    private fun titles() = store { titles(it) }

    /** Something this app wrote. */
    private fun put(row: JSONObject) = store { s ->
        val had = ask(s, JSONObject().put("op", "all")).getJSONArray("records")
        val was = (0 until had.length()).map(had::getJSONObject).find { it.getString("id") == row.getString("id") }
        val (rev, seq) = listOf("rev", "seq").map { was?.getLong(it) ?: 0 }
        val answer = ask(s, JSONObject().put("op", "putIfUnchanged").put("rows", JSONArray().put(JSONObject().put("record", row.put("rev", rev + 1)).put("baseRev", rev).put("baseSeq", seq))))
        assertEquals("$answer", 0, answer.getJSONArray("conflicts").length())
    }

    private var runs = 0

    /** The old app started: it writes its widget's list each time. */
    private fun ran() {
        File(app.filesDir, "native/snapshot.json").apply { parentFile!!.mkdirs() }.writeText("[]" + " ".repeat(++runs))
        // (Another process than the one that moved.)
        MoveGate.forget()
    }

    private fun FakeOldData.add(vararg rows: JSONObject, of: String = "ensydo-u1") {
        val ids = rows.map { it.getString("id") }
        table(of, "records", dbs[of]!!["records"]!!.filter { it.getString("id") !in ids } + rows)
    }

    private fun FakeOldData.file(id: String, bytes: ByteArray, of: String = "ensydo-u1") =
        table(of, "files", dbs[of]!!["files"]!!.filter { it.getString("id") != id } + JSONObject().put("id", id).put("data", b(bytes)).put("at", 1).put("keep", true))

    private fun FakeOldData.drop(vararg keys: String) = local.keys.removeAll(keys.toSet())

    /** Moved, used, undone, and used there: each app has what the other doesn't. */
    private fun both(): FakeOldData {
        val old = oldAccount(app, master)
        assertEquals(Moved.Done(0), move(old))
        assertTrue(MoveGate.settled(app))
        put(row("n", "Added here", dirty = true, ts = LATER))
        put(row("c", "Changed here", dirty = true, ts = LATER))
        File(Transfers.heldOf(app), "here.kept").writeBytes(byteArrayOf(9))
        old.add(row("o", "Added there", dirty = true, ts = LATER), row("d", "Changed there", dirty = true, ts = LATER))
        old.file("there", ByteArray(1000) { 8 })
        old.local["ensydo:token-ks"] = Vault.seal("the-token-after")
        ran()
        return old
    }

    private val joined = mapOf(
        "a" to "Synced", "b" to "Not synced 🎉", "c" to "Changed here", "d" to "Changed there", "e" to "5",
        "n" to "Added here", "o" to "Added there",
    )

    /** Every file that's this app's own: its store, key, session, way back and attachments. */
    private fun own(): Map<String, String> =
        (app.noBackupFilesDir.walkTopDown() + Transfers.heldOf(app).walkTopDown() + Transfers.localOf(app).walkTopDown())
            .filter { it.isFile && "/move/" !in it.path && !it.name.endsWith("-shm") && !(it.name.endsWith("-wal") && it.length() == 0L) }
            .associate { it.relativeTo(app.dataDir).path to it.readBytes().contentHashCode().toString() + ":" + it.length() }

    private fun complete(message: String = "") {
        assertEquals(message, joined, titles())
        assertEquals(message, setOf("kept.kept", "here.kept", "there.kept"), Transfers.heldOf(app).list()!!.toSet())
        assertArrayEquals(message, byteArrayOf(9), File(Transfers.heldOf(app), "here.kept").readBytes())
        assertEquals(message, Session("https://ensydo.example.org", "ada@example.org", "u1", "the-token-after"), keys.session())
        assertTrue(message, MoveGate.settled(app))
    }

    @Test
    fun whatEitherAppAddedOrChangedIsThereOnce() {
        val old = both()
        assertFalse(MoveGate.settled(app))
        assertThrows(MoveOpenException::class.java) { keys.storageKey(db) }
        assertEquals(Moved.Done(0), move(old))
        complete()
        assertFalse(MoveGate.untold(app))
        // The store before stays until the app has opened the new one.
        val before = File(MoveGate.dir(app), MoveGate.BEFORE)
        assertTrue(before.exists())
        MoveGate.opened(app)
        assertFalse(before.exists())
        // Nothing more to do; and a third time is as the second.
        old.asked.clear()
        assertEquals(Moved.Done(0), move(old))
        assertEquals(emptyList<String>(), old.asked)
        ran()
        assertEquals(Moved.Done(0), move(old))
        complete()
    }

    /** The app killed after each step: before `ready` this app's own is untouched, after it the next start goes on. */
    @Test
    fun killedAnywhereTheNextStartHasBoth() {
        val steps = mutableListOf<String>()
        move(both()) { steps += it }
        assertTrue("$steps", steps.containsAll(listOf("written", "leftovers", "checked", "files", "next-session", "ready", "store-before", "store", "session", "done", "over")))
        for (at in steps.distinct()) {
            clean()
            val old = both()
            val was = own()
            assertThrows(Stop::class.java) { move(old) { if (it == at) throw Stop() } }
            MoveGate.forget()
            if (steps.indexOf(at) < steps.indexOf("ready")) {
                assertEquals(at, was, own().filterKeys { !it.endsWith("there.kept") })
            }
            if (at != "over") {
                assertFalse(at, MoveGate.settled(app))
                assertNull(at, keys.session())
            }
            assertEquals(at, Moved.Done(0), move(old))
            complete(at)
            assertFalse(at, File(MoveGate.dir(app), "ready").exists())
        }
    }

    /** Back in the old app between `ready` and `done`: what was done there comes too. */
    @Test
    fun theOldAppUsedBeforeTheJoinedStoreIsInPlace() {
        for (at in listOf("ready", "store-before", "store", "session")) {
            clean()
            val old = both()
            assertThrows(Stop::class.java) { move(old) { if (it == at) throw Stop() } }
            old.add(row("p", "Last of all", dirty = true, ts = LATER))
            ran()
            assertEquals(at, Moved.Done(0), move(old))
            assertEquals(at, joined + ("p" to "Last of all"), titles())
            assertTrue(at, MoveGate.settled(app))
        }
    }

    /** Whatever fails, and going on without: this app's own is as it was, byte for byte. */
    @Test
    fun aFailureOrGoingOnWithoutLeavesThisAppsOwn() {
        val old = both()
        val was = own()
        for (op in listOf("about", "open", "rows", "keys", "row", "part")) {
            old.before = { o, _ -> if (o == op) throw OldDataException("renderer") }
            val failed = move(old) as Moved.Failed
            assertEquals(op, "read-renderer", failed.reason)
            assertFalse(op, MoveGate.settled(app))
            assertEquals(op, was, own().filterKeys { !it.endsWith("there.kept") })
        }
        old.before = { _, _ -> }
        assertEquals(Moved.NoSpace, runBlocking { mover(old, { Mover.RESERVE - 1 }).run() })
        assertThrows(Stop::class.java) { move(old) { if (it == "files") throw Stop() } }
        runBlocking { mover(old).goOnWithout(Moved.Rest("u1", server = "https://ensydo.example.org", entries = 6)) }
        assertEquals(was, own())
        assertTrue(MoveGate.settled(app))
        assertEquals(6, MoveGate.leftOf(app, "u1"))
        assertEquals("the-token", keys.session()!!.token)
        // The next time the old app ran, there's another try.
        ran()
        assertEquals(Moved.Done(0), move(old))
        complete()
    }

    /** What's `ready` is no try any more: going on without finishes it. */
    @Test
    fun goingOnWithoutAfterReadyFinishes() {
        val old = both()
        assertThrows(Stop::class.java) { move(old) { if (it == "store-before") throw Stop() } }
        MoveGate.forget()
        runBlocking { mover(old).goOnWithout(Moved.Rest("u1")) }
        complete()
    }

    /** The joined store lost before it had its place: this app's own is never taken for it. */
    @Test
    fun aLostJoinedStoreIsMadeAgain() {
        for (at in listOf("ready", "store-before")) {
            clean()
            val old = both()
            assertThrows(Stop::class.java) { move(old) { if (it == at) throw Stop() } }
            assertTrue(at, File(MoveGate.dir(app), AppViewModel.DB).delete())
            MoveGate.forget()
            assertEquals(at, "disk", (move(old) as Moved.Failed).reason)
            assertFalse(at, MoveGate.settled(app))
            assertEquals(at, Moved.Done(0), move(old))
            complete(at)
        }
    }

    /** [both], and the old app is somebody else's by now, whose data opens unless [keys] is false. */
    private fun another(keys: Boolean = true, master: String = newKey()) = both().apply { other(this, keys, master) }

    private fun other(old: FakeOldData, keys: Boolean = true, master: String = newKey()) = old.apply {
        local["ensydo:me"] = """{"id":"u2","email":null}"""
        local["ensydo:me-private"] = """{"email":"bob@example.org"}"""
        table("ensydo-u2", "records", listOf(row("x", "Theirs", dirty = true)))
        val (sealed, copy) = binding(app, "u2", master)
        val opens = if (keys) arrayOf("localKey" to Vault.seal(newStorageKey(DeviceKeys.random32())), "sealedMasterKey" to Vault.seal(sealed), "sessionKeyCopy" to Vault.seal(copy)) else arrayOf("localKeyMk" to "lk1:AAAA")
        meta("ensydo-u2", *opens, "payloadSchema" to "4")
    }

    private fun aside() = Aside.list(app).map { it.owner!!.userId to it.kept }

    /** Another account's that doesn't open: neither is touched, and it's said. */
    @Test
    fun anotherAccountsDataTakesNobodysPlace() {
        val old = another(keys = false)
        val was = own()
        val ended = move(old) as Moved.Locked
        assertEquals(Moved.Way.None, ended.way)
        assertEquals(1, ended.rest.entries)
        assertTrue(ended.rest.apart)
        assertEquals(was, own())
        assertFalse(MoveGate.settled(app))
    }

    /** Another account's that opens: this app's own goes aside with its key and its unsent work, and theirs moves. */
    // @feature:app.lost-key
    @Test
    fun anotherAccountsDataMovesAndThisAppsOwnGoesAside() {
        val steps = mutableListOf<String>()
        assertEquals(Moved.Done(0), move(another()) { steps += it })
        assertTrue("$steps", steps.containsAll(listOf("aside", "anew")))
        for (at in listOf<String?>(null) + steps.distinct()) {
            clean()
            val old = another()
            if (at != null) assertThrows(Stop::class.java) { move(old) { if (it == at) throw Stop() } }
            MoveGate.forget()
            assertEquals(at, Moved.Done(0), move(old))
            assertTrue(at, MoveGate.settled(app))
            assertEquals(at, mapOf("x" to "Theirs"), titles())
            assertEquals(at, "u2", keys.session()!!.userId)
            assertEquals(at, listOf("u1" to true), aside())
            assertFalse(at, File(Transfers.heldOf(app), "here.kept").exists())
            assertTrue(at, File(app.noBackupFilesDir, "aside/1/held-files/here.kept").exists())
        }
    }

    /** What the one set aside had added outside the app waits for them, too. */
    // @feature:app.lost-key
    @Test
    fun aQuickAddWaitsForWhoWasSetAside() {
        val old = oldAccount(app, master)
        assertEquals(Moved.Done(0), move(old))
        assertEquals(QuickAdds.Kept.Kept, QuickAdds.add(app, "Milk", "", "", 1_000_000L, ONE))
        other(old)
        ran()
        // (Whoever moves in hears nothing of it.)
        assertEquals(Moved.Done(0), move(old))
        assertEquals("u2", keys.session()!!.userId)
        assertEquals(emptyList<String>(), QuickAdds.waiting(app).map { it.id })
        old.local["ensydo:me"] = """{"id":"u1","email":null}"""
        old.local["ensydo:me-private"] = """{"email":"ada@example.org"}"""
        ran()
        assertEquals(Moved.Done(0), move(old))
        assertEquals("u1", keys.session()!!.userId)
        assertEquals(listOf(ONE), QuickAdds.waiting(app).map { it.id })
    }

    /** Killed once theirs is aside and before the rest of what this app kept of them went: the next start still sees to it. */
    // @feature:app.lost-key
    @Test
    fun whatWasTheirsIsGoneWhereverItStopped() {
        val prefs = app.getSharedPreferences("ensydo", 0)
        val inAside = mutableListOf<String>()
        try {
            Aside.step = { inAside += it }
            assertEquals(Moved.Done(0), move(another()))
            assertTrue("$inAside", "over" in inAside)
            for (at in listOf("set-aside", "aside") + inAside.distinct()) {
                clean()
                prefs.edit().putString("lastSpace", "theirs").commit()
                val old = another()
                Aside.step = { if (it == at) throw Stop() }
                assertThrows(at, Stop::class.java) { move(old) { if (it == at) throw Stop() } }
                Aside.step = {}
                MoveGate.forget()
                assertEquals(at, Moved.Done(0), move(old))
                assertNull(at, prefs.getString("lastSpace", null))
                assertEquals(at, listOf("u1" to true), aside())
                assertFalse(at, Aside.leftTraces(app))
            }
        } finally {
            Aside.step = {}
        }
    }

    /** The store a join replaced doesn't outlast a log-out in the old app: it opens like the joined one. */
    // @feature:app.lost-key
    @Test
    fun theStoreBeforeGoesWithTheBinding() {
        for (theirs in listOf(false, true)) {
            clean()
            val old = both()
            assertEquals(Moved.Done(0), move(old))
            val before = File(MoveGate.dir(app), MoveGate.BEFORE)
            assertTrue(before.exists())
            // Never opened here; undone again, and logged out there.
            if (theirs) {
                other(old)
            } else {
                old.dbs.clear()
                old.drop("ensydo:me", "ensydo:me-private", "ensydo:token-ks", "ensydo:token")
            }
            ran()
            assertEquals(Moved.Done(0), move(old))
            assertFalse(before.exists())
        }
    }

    /** The same ID on another server is somebody else, too. */
    // @feature:app.lost-key
    @Test
    fun theSameIdOnAnotherServerIsSomebodyElse() {
        val old = both()
        old.local["ensydo:server"] = "https://another.example.org"
        assertEquals(Moved.Done(0), move(old))
        assertEquals("https://another.example.org", keys.session()!!.server)
        assertFalse("n" in titles())
        assertEquals(listOf("u1" to true), aside())
    }

    /** Set aside for somebody else, and then the old app is theirs again: back first, and joined. */
    // @feature:app.lost-key
    @Test
    fun whoWasSetAsideIsJoinedWhenTheOldAppIsTheirsAgain() {
        for (cut in listOf(null, "aside", "back", "ready")) {
            clean()
            val old = another()
            assertEquals(Moved.Done(0), move(old))
            old.local["ensydo:me"] = """{"id":"u1","email":null}"""
            old.local["ensydo:me-private"] = """{"email":"ada@example.org"}"""
            ran()
            if (cut != null) assertThrows(cut, Stop::class.java) { move(old) { if (it == cut) throw Stop() } }
            MoveGate.forget()
            assertEquals(cut, Moved.Done(0), move(old))
            complete(cut.orEmpty())
            assertEquals(cut, listOf("u2" to true), Aside.list(app).filter { it.n > 0 }.map { it.owner!!.userId to it.kept })
        }
    }

    /** Logged out in the old app: not signed in here either, nothing is lost, and nothing opens it but a log-in. */
    @Test
    fun loggedOutInTheOldAppIsLoggedOutHere() {
        for (at in listOf(null, "unbound", "signed-out")) {
            clean()
            val old = both()
            old.dbs.clear()
            old.drop("ensydo:me", "ensydo:me-private", "ensydo:token-ks", "ensydo:token")
            if (at != null) assertThrows(Stop::class.java) { move(old) { if (it == at) throw Stop() } }
            MoveGate.forget()
            assertEquals(at, Moved.Done(0), move(old))
            assertTrue(at, MoveGate.settled(app))
            assertNull(at, keys.session())
            store {
                assertEquals("Added here", titles(it)["n"])
                assertTrue(meta(it, "sealedMasterKey").isNullOrEmpty())
                assertTrue(meta(it, "sessionKeyCopy").isNullOrEmpty())
            }
            assertNotNull(keys.wayBack())
        }
    }

    /** "Can't read whose" is no log-out. */
    @Test
    fun tasksWithoutAnOwnerSignNobodyOut() {
        val old = both()
        old.drop("ensydo:me")
        val was = own()
        assertEquals(Moved.Way.None, (move(old) as Moved.Locked).way)
        assertEquals(was, own())
    }

    /** Logged out here, then signed in there: it comes as the first time. */
    @Test
    fun anEmptyStoreHereTakesTheOldAppsData() {
        for (at in listOf(null, "anew", "written", "store", "session")) {
            clean()
            val old = both()
            store { ask(it, JSONObject().put("op", "clear")) }
            keys.forget(data = true)
            Transfers.heldOf(app).deleteRecursively()
            if (at != null) assertThrows(Stop::class.java) { move(old) { if (it == at) throw Stop() } }
            MoveGate.forget()
            assertEquals(at, Moved.Done(0), move(old))
            assertEquals(at, joined - "n" + ("c" to "Third"), titles())
            assertEquals(at, "the-token-after", keys.session()!!.token)
        }
    }

    /** No server says what was deleted: both stay, and they hear that something may be back. */
    @Test
    fun aProfileOnThisPhoneOnlyIsJoinedAndTheyHearOfIt() {
        val old = oldProfile(master)
        assertEquals(Moved.Done(0), move(old))
        put(row("n", "Added here", dirty = true, ts = LATER))
        old.add(row("o", "Added there", dirty = true, ts = LATER), of = "ensydo-p1")
        old.file("f2", byteArrayOf(4), of = "ensydo-p1")
        ran()
        assertEquals(Moved.Done(0, joined = true), move(old))
        assertEquals(mapOf("a" to "Only here", "n" to "Added here", "o" to "Added there"), titles())
        assertEquals(Session("", "", "p1", "", local = true), keys.session())
        assertEquals(setOf("f1.local", "f2.local"), Transfers.localOf(app).list()!!.toSet())
        MoveGate.forget()
        assertTrue(MoveGate.settled(app))
        assertTrue(MoveGate.untold(app))
        MoveGate.hear(app)
        assertFalse(MoveGate.untold(app))
    }

    /** What was added outside the app and came along is done here, and not again. */
    @Test
    fun whatWasAddedOutsideTheAppComesOnce() {
        val queue = File(app.filesDir, "native/queue.json").apply { parentFile!!.mkdirs() }
        fun add(id: String, title: String) = JSONObject().put("type", "add").put("qid", id).put("at", 1_000_000L).put("title", title)
        Vault.writeSealed(queue, JSONArray(listOf(add(ONE, "Milk"))).toString())
        val old = oldAccount(app, master)
        assertEquals(Moved.Done(0), move(old))
        assertEquals(listOf(ONE), QuickAdds.waiting(app).map { it.id })
        // Added by now.
        QuickAdds.clear(app)
        Vault.writeSealed(queue, JSONArray(listOf(add(ONE, "Milk"), add(TWO, "Bread"))).toString())
        ran()
        assertThrows(Stop::class.java) { move(old) { if (it == "leftovers") throw Stop() } }
        assertEquals(Moved.Done(0), move(old))
        assertEquals(listOf(TWO), QuickAdds.waiting(app).map { it.id })
    }

    /** Two master keys: neither opens it without the password, so nothing is sent under one nobody confirmed. */
    @Test
    fun anotherMasterKeyAsksForThePassword() {
        val old = both()
        val (sealed, copy) = binding(app, "u1", newKey())
        old.table(
            "ensydo-u1", "meta",
            old.dbs["ensydo-u1"]!!["meta"]!!.filter { it.getString("key") !in listOf("sealedMasterKey", "sessionKeyCopy") } +
                JSONObject().put("key", "sealedMasterKey").put("value", Vault.seal(sealed)) + JSONObject().put("key", "sessionKeyCopy").put("value", Vault.seal(copy)),
        )
        assertEquals(Moved.Done(0), move(old))
        complete()
        store { assertTrue(meta(it, "sealedMasterKey").isNullOrEmpty()) }
    }

    private companion object {
        const val LATER = "00000000100aadev2"
        const val ONE = "11111111-1111-4111-8111-111111111111"
        const val TWO = "22222222-2222-4222-8222-222222222222"
    }
}
