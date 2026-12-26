package com.ensydo.nativeapp.movein

import android.app.Application
import android.util.Base64
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.LocalCounts
import com.ensydo.nativeapp.core.LocalMoves
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.PendingMove
import com.ensydo.nativeapp.core.Transfers
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.shared.Vault
import java.io.File
import java.io.IOException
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
import uniffi.ensydo_core_uniffi.newStorageKey

/** The profile the old app still had beside the one that's signed in (s0w7UGSM), through the real Rust core. */
@RunWith(RobolectricTestRunner::class)
class LeftProfileTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val keys = DeviceKeys(app)
    private val moves = LocalMoves(keys.localMoveFile)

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

    private fun mover(old: OldData, free: () -> Long = { Long.MAX_VALUE }, step: (String) -> Unit = {}) = Mover(app, { use -> use(old) }, free, step)

    private fun move(old: OldData) = runBlocking { mover(old).run() }

    private fun newKey() = Base64.encodeToString(DeviceKeys.random32(), Base64.NO_WRAP)

    private fun row(id: String, title: String, type: String = "item") = JSONObject()
        .put("id", id).put("spaceId", "p1").put("keyId", "master").put("seq", 0).put("rev", 1).put("dirty", true)
        .put("payload", JSONObject().put("type", type).put("schema", 4).put("ts", JSONObject().put("title", "00000000100aadev2")).put("fields", JSONObject().put("title", title)))
        .put("synced", JSONObject.NULL).put("pending", JSONObject.NULL)

    /** An account with its session only: what's its own is MoverTest's. */
    private fun account() = FakeOldData().apply {
        local["ensydo:me"] = """{"id":"u1","email":null}"""
        local["ensydo:server"] = "https://ensydo.example.org"
        local["ensydo:token-ks"] = Vault.seal("the-token")
    }

    private fun FakeOldData.profile(id: String = "p1", masterKey: String = Vault.seal(newKey()), records: List<JSONObject> = listOf(row("a", "Only here"))) = apply {
        table("ensydo-$id", "records", records)
        meta(
            "ensydo-$id",
            "localKey" to newStorageKey(DeviceKeys.random32()),
            "localKeys" to JSONObject().put("masterKey", masterKey).put("recovery", JSONObject().put("salt", "s")).put("recoveryKnown", true).toString(),
            "payloadSchema" to "4",
        )
        val bytes = JSONObject().put("\$b", Base64.encodeToString(byteArrayOf(1, 2, 3), Base64.NO_WRAP))
        table("ensydo-$id", "files", listOf(JSONObject().put("id", "f-$id").put("data", bytes).put("at", 1)))
    }

    private fun FakeOldData.left(id: String = "p1") = apply { local["ensydo:local-left"] = """{"id":"$id","local":true}""" }

    private fun FakeOldData.moving(more: String = "") = apply { local["ensydo:move"] = """{"me":{"id":"p1","local":true},"at":1$more}""" }

    private fun file() = File(Transfers.localOf(app), "f-p1.local")

    private fun kept(): PendingMove = moves.read()!!.also {
        assertEquals("p1", it.userId)
        assertEquals(1L, it.counts.tasks)
        assertArrayEquals(byteArrayOf(1, 2, 3), file().readBytes())
        assertEquals("u1", keys.session()?.userId ?: "u1")
        assertFalse(File(MoveGate.dir(app), "left.db").exists())
        assertTrue(MoveGate.dir(app).list()!!.none { it.startsWith("left-tries") })
    }

    @Test
    fun aProfileLeftBesideTheAccountWaitsForTheQuestion() {
        assertEquals(Moved.Done(0), move(account().profile().left()))
        val move = kept()
        assertNull(move.join)
        assertNull(move.into)
        assertFalse(move.added)
        // Sealed: neither its tasks nor its key in the clear.
        val text = keys.localMoveFile.readText()
        assertFalse(text.contains("Only here"))
        assertFalse(text.contains("bundle"))
        assertTrue("joined-p1" in MoveGate.dir(app).list()!!)
    }

    /** Start syncing cut short: what was answered goes on as it was. */
    @Test
    fun aMoveUnderWayGoesOnAsItWasAnswered() {
        for ((more, want) in listOf(
            "" to listOf(null, null, false, false),
            ""","adding":"u1"""" to listOf(true, "u1", false, false),
            ""","adding":"u1","addingNew":true""" to listOf(false, "u1", false, false),
            ""","filesInto":"u1"""" to listOf(true, "u1", true, true),
        )) {
            clean()
            assertEquals(more, Moved.Done(0), move(account().profile().moving(more).left()))
            val m = kept()
            assertEquals(more, want, listOf(m.join, m.into, m.added, m.arrived))
        }
    }

    /** Nobody signed in, and Start syncing not done: the profile opens again, with all of it. */
    @Test
    fun withNobodySignedInTheProfileOpensAgain() {
        val old = FakeOldData().profile().moving()
        assertEquals(Moved.Done(0), move(old))
        assertEquals("p1", keys.session()!!.userId)
        assertTrue(keys.session()!!.local)
        assertFalse(moves.exists())
    }

    /** Logged out of the account that has its tasks already: only its attachments wait. */
    @Test
    fun withNobodySignedInWhatAnAccountHasIsntAProfileAgain() {
        assertEquals(Moved.Done(0), move(FakeOldData().profile().moving(""","filesInto":"u1"""")))
        assertNull(keys.session())
        assertTrue(kept().arrived)
    }

    @Test
    fun aProfileWithNothingInItIsntAskedAbout() {
        val old = account().profile(records = listOf(row("s", "", type = "settings"))).left()
        assertEquals(Moved.Done(0), move(old))
        assertFalse(moves.exists())
        assertFalse(file().exists())
    }

    /** Its keys don't open here: it stays, and that's said, but not as the account's. */
    @Test
    fun oneThatDoesntOpenStaysAndIsCounted() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 8 }, "AES")
        val lost = Vault.seal(newKey())
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        val old = account().profile(masterKey = lost, records = listOf(row("a", "1"), row("b", "2"))).left()
        assertEquals(Moved.Done(2), move(old))
        assertFalse(moves.exists())
        assertEquals("u1", keys.session()!!.userId)
        assertEquals(0L, MoveGate.leftOf(app, "u1"))
        assertEquals(2L, MoveGate.leftOf(app, "p1"))
        assertNotNull(old.dbs["ensydo-p1"])
    }

    /** There's room for one: the other is counted. */
    @Test
    fun aSecondProfileStays() {
        val old = account().profile().moving().profile("p2", records = listOf(row("x", "1"), row("y", "2"), row("z", "3"))).left("p2")
        assertEquals(Moved.Done(3), move(old))
        kept()
        assertEquals(3L, MoveGate.leftOf(app, "p2"))
        // Beside a profile on this phone only, too.
        clean()
        val local = FakeOldData().profile().profile("p2").left("p2")
        local.local["ensydo:me"] = """{"id":"p1","local":true}"""
        assertEquals(Moved.Done(1), move(local))
        assertEquals("p1", keys.session()!!.userId)
        assertFalse(moves.exists())
    }

    /** The app killed after each step: the next start has the account and the profile, once. */
    @Test
    fun killedAnywhereBothAreThere() {
        for (at in listOf("left-read", "left-files", "left-kept", "left")) {
            clean()
            val old = account().profile().left()
            assertThrows(at, Stop::class.java) { runBlocking { mover(old, step = { if (it == at) throw Stop() }).run() } }
            MoveGate.forget() // the process is gone
            assertNull(at, keys.session())
            assertEquals(at, Moved.Done(0), move(old))
            kept()
            assertEquals("u1", keys.session()!!.userId)
        }
    }

    /** It never keeps the account's own data from arriving: a second failure leaves it, said; so does one that ends the app. */
    @Test
    fun whatFailsForGoodDoesntHoldUpTheAccount() {
        val broken = { at: String -> if (at == "left-files") throw IOException("broken") }
        val old = account().profile().left()
        assertEquals("disk", (runBlocking { mover(old, step = broken).run() } as Moved.Failed).reason)
        assertFalse(MoveGate.settled(app))
        assertEquals(Moved.Done(1), runBlocking { mover(old, step = broken).run() })
        assertFalse(moves.exists())
        assertFalse(file().exists())
        assertEquals("u1", keys.session()!!.userId)
        clean()
        val killed = { at: String -> if (at == "left-read") throw Stop() }
        repeat(4) { assertThrows(Stop::class.java) { runBlocking { mover(old, step = killed).run() } } }
        assertEquals(Moved.Done(1), runBlocking { mover(old, step = killed).run() })
    }

    /** A full phone is said each time, never taken for a profile that can't come. */
    @Test
    fun aFullPhoneIsSaid() {
        val old = account().profile().left()
        repeat(3) { assertEquals(Moved.NoSpace, runBlocking { mover(old, { Mover.RESERVE - 1 }).run() }) }
        assertEquals(Moved.Done(0), move(old))
        kept()
    }

    /** Room for the account, and not for what the profile needs meanwhile: said as a full phone, however often, never given up. */
    @Test
    fun tooLittleRoomForTheProfileIsAFullPhone() {
        val old = account().profile().left()
        var room = Long.MAX_VALUE
        val fills = { at: String -> if (at == "left-files") room = Mover.RESERVE + 1 }
        repeat(3) {
            room = Long.MAX_VALUE
            assertEquals(Moved.NoSpace, runBlocking { mover(old, { room }, fills).run() })
            assertFalse(moves.exists())
            assertFalse(file().exists())
        }
        assertEquals(Moved.Done(0), move(old))
        kept()
    }

    /** What fails after the tasks were kept: it's said that they stay, so they aren't here as well. */
    @Test
    fun aFailureAfterTheTasksWereKeptTakesThemBack() {
        val old = account().profile().left()
        val broken = { at: String -> if (at == "left-kept" || at == "left") throw IOException("broken") }
        repeat(2) {
            runBlocking { mover(old, step = broken).run() }
            assertFalse(moves.exists())
            assertFalse(file().exists())
            assertFalse("joined-p1" in MoveGate.dir(app).list()!!)
        }
        assertEquals(1L, MoveGate.leftOf(app, "p1"))
    }

    /** The app killed once isn't a failure: the next one is tried again. */
    @Test
    fun aKillIsntAFailure() {
        val old = account().profile().left()
        assertThrows(Stop::class.java) { runBlocking { mover(old, step = { if (it == "left-read") throw Stop() }).run() } }
        assertTrue(runBlocking { mover(old, step = { if (it == "left-read") throw IOException("broken") }).run() } is Moved.Failed)
        assertEquals(Moved.Done(0), move(old))
        kept()
    }

    /** The log-in it was for didn't hold: the next one moves it again, so it isn't here twice. */
    @Test
    fun whatATryKeptGoesWhenTheLogInDoesntHold() {
        val old = account().profile().left()
        assertThrows(Stop::class.java) { runBlocking { mover(old, step = { if (it == "left") throw Stop() }).run() } }
        assertTrue(moves.exists())
        LeftProfile.undoTried(app)
        assertFalse(moves.exists())
        assertFalse("joined-p1" in MoveGate.dir(app).list()!!)
        // Tasks of this app's own that wait are nobody's try.
        moves.write(PendingMove("own", LocalCounts.parse(null), "q1"))
        MoveGate.note(File(MoveGate.dir(app), "left-tries-p1"), "1 0")
        LeftProfile.undoTried(app)
        assertEquals("own", moves.read()!!.bundle)
    }

    /** What stays of each is its own: the account's log-out says and forgets only the account's. */
    @Test
    fun theAccountsLogOutDoesntForgetTheOthers() {
        runBlocking { mover(account()).goOnWithout(Moved.Rest("u1", entries = 5, other = "p1")) }
        assertEquals(5L, MoveGate.leftOf(app, "u1"))
        assertEquals(MoveGate.UNKNOWN, MoveGate.leftOf(app, "p1"))
        MoveGate.leftGone(app, "u1")
        assertEquals(0L, MoveGate.leftOf(app, "u1"))
        assertEquals(MoveGate.UNKNOWN, MoveGate.leftOf(app, "p1"))
        assertTrue(MoveGate.unreadable(app) > 0)
        MoveGate.leftGone(app, "p1")
        assertEquals(0L, MoveGate.unreadable(app))
    }

    /** They go on without it because the account's data doesn't open: the profile beside it is still known of. */
    @Test
    fun aLockedAccountSaysWhoElseIsThere() {
        val old = account().profile().left()
        Vault.testKey = SecretKeySpec(ByteArray(32) { 8 }, "AES")
        val lost = Vault.seal(newKey())
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        old.table("ensydo-u1", "records", listOf(row("x", "Theirs")))
        old.meta("ensydo-u1", "localKey" to lost)
        val rest = when (val m = move(old)) {
            is Moved.Locked -> m.rest
            is Moved.Failed -> m.rest
            else -> throw AssertionError("$m")
        }
        assertEquals("p1", rest.other)
    }

    /** They go on without the old data: nothing of the profile is kept half, and it's still in the old app. */
    @Test
    fun goingOnWithoutTakesWhatWasKeptBack() {
        val old = account().profile().left()
        assertThrows(Stop::class.java) { runBlocking { mover(old, step = { if (it == "left") throw Stop() }).run() } }
        runBlocking { mover(old).goOnWithout(Moved.Rest("u1", entries = 1)) }
        assertFalse(moves.exists())
        assertFalse(file().exists())
        assertFalse("joined-p1" in MoveGate.dir(app).list()!!)
        assertNotNull(old.dbs["ensydo-p1"])
    }

    /** The account signed in to this app first, which has a profile's tasks waiting already: those stay. */
    @Test
    fun thisAppsOwnWaitingTasksAreNeverWrittenOver() {
        val old = account().profile().left()
        val own = PendingMove("own", LocalCounts.parse(null), "q1")
        MoveGate.begin(app)
        moves.write(own)
        val about = runBlocking { old.ask("about") as JSONObject }.getJSONObject("local")
        val stays = runBlocking { LeftProfile(app, old, about, NOT_READ) {}.take("u1", alone = false, again = false) }
        assertEquals(1L, stays.n)
        assertEquals("p1", stays.whose)
        assertEquals("own", moves.read()!!.bundle)
    }

    private fun clean() {
        for (f in listOf(app.noBackupFilesDir, Transfers.localOf(app), Transfers.heldOf(app), File(app.filesDir, AppViewModel.DB))) f.listFiles()?.forEach { it.deleteRecursively() }
        MoveGate.forget()
    }

    private companion object {
        val NOT_READ = object : LeftProfile.Source {
            override suspend fun records(db: String, total: Long, tables: JSONObject, take: (String) -> uniffi.ensydo_core_uniffi.MovedRows) = throw OldDataException("read")
            override suspend fun meta(db: String) = throw OldDataException("read")
            override fun typed(db: String, into: uniffi.ensydo_core_uniffi.MoveIn) = throw OldDataException("read")
            override suspend fun files(db: String) = throw OldDataException("read")
            override fun room(more: Long) = Unit
            override fun full() = false
        }
    }
}
