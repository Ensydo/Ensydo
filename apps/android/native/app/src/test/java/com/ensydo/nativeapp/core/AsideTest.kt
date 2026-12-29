package com.ensydo.nativeapp.core

import android.app.Application
import android.os.Looper
import android.util.Base64
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.CardLines
import com.ensydo.nativeapp.KeptDrafts
import com.ensydo.nativeapp.PickedNotes
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.capture.KeptShares
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.movein.OldCopy
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.shared.Vault
import java.io.File
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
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
import uniffi.ensydo_core_uniffi.MoveIn
import uniffi.ensydo_core_uniffi.SqliteStore
import uniffi.ensydo_core_uniffi.newStorageKey
import uniffi.ensydo_core_uniffi.unbindStore

/** A store whose key this phone has lost: aside, back again, and stopped at every step of both. */
@RunWith(RobolectricTestRunner::class)
class AsideTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val db = File(app.noBackupFilesDir, AppViewModel.DB)
    private val aside = File(app.noBackupFilesDir, "aside")
    private val held = Transfers.heldOf(app)
    private val own = Transfers.localOf(app)
    private val screens = mutableListOf<ViewModelStore>()

    private class Stop : Error()

    @Before
    fun key() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        keystore(7)
    }

    @After
    fun tidy() {
        Aside.step = {}
        screens.forEach { it.clear() }
        shadowOf(Looper.getMainLooper()).idle()
        ReminderActions.closing.await(System.nanoTime() + 5_000_000_000L)
        Vault.testKey = null
    }

    /** Another number: the Keystore has lost its key and made a new one. */
    private fun keystore(n: Int) {
        Vault.testKey = SecretKeySpec(ByteArray(32) { n.toByte() }, "AES")
    }

    private fun clean() {
        for (f in listOf(File(app.noBackupFilesDir, "device"), File(app.noBackupFilesDir, KeptShares.DIR), aside, held, own)) f.deleteRecursively()
        app.noBackupFilesDir.listFiles()!!.filter { it.name.startsWith(AppViewModel.DB) }.forEach { it.delete() }
        keystore(7)
    }

    private fun ask(store: SqliteStore, op: JSONObject) = JSONObject(store.answer(op.put("effect", "storage").toString(), ByteArray(0)).json)

    private fun meta(store: SqliteStore, key: String) = ask(store, JSONObject().put("op", "getMeta").put("key", key)).getString("value")

    private fun binding(user: String, master: String): Pair<String, String> {
        val f = File(app.cacheDir, "scratch-${System.nanoTime()}.db")
        val key = newStorageKey(DeviceKeys.random32())
        MoveIn.open(f.path, key, DeviceKeys.random32(), user).use { it.bindLocal(user, master, null); it.finish() }
        return SqliteStore.open(f.path, key, DeviceKeys.random32()).use { meta(it, "sealedMasterKey") to meta(it, "sessionKeyCopy") }
    }

    private fun rows(title: String) = JSONArray().put(
        JSONObject().put("id", "a").put("spaceId", "L").put("keyId", "L:1").put("seq", 7).put("rev", 3).put("dirty", true)
            .put("payload", JSONObject().put("type", "item").put("schema", 4).put("ts", JSONObject()).put("fields", JSONObject().put("title", title)))
            .put("synced", JSONObject.NULL).put("pending", JSONObject.NULL),
    ).toString()

    private val account = Session("https://a.example", "ada@example.org", "u1", "token")
    private val profile = Session("", "", "p1", "", local = true)

    /** [s]'s store in use on this phone, with one unsent task ([title] null: none, a log-in's own). */
    private fun store(s: Session, title: String?, master: String = MASTER, slot: String? = RECOVERY_SLOT) {
        val keys = DeviceKeys(app)
        val key = keys.storageKey(db)
        MoveIn.open(db.path, key, DeviceKeys.random32(), s.userId).use {
            if (s.local) it.bindLocal(s.userId, master, slot) else binding(s.userId, master).let { (sealed, copy) -> assertTrue(it.bind(s.userId, sealed, copy)) }
            if (title != null) {
                it.meta("""[{"key":"payloadSchema","value":"4"}]""")
                it.records(rows(title))
                it.checkRecords(rows(title))
            }
            it.finish()
        }
        keys.save(s)
        SqliteStore.open(db.path, key, DeviceKeys.random32()).use { keys.keepWayBack(it, key, s) }
    }

    private fun files(title: String) {
        held.mkdirs()
        own.mkdirs()
        File(held, "one.kept").writeText("held $title")
        File(own, "one.local").writeText("own $title")
    }

    private fun title(at: File = db, key: String = DeviceKeys(app).keptKey()!!): String? = SqliteStore.open(at.path, key, DeviceKeys.random32()).use { s ->
        val all = ask(s, JSONObject().put("op", "dirty")).getJSONArray("records")
        if (all.length() == 0) null else all.getJSONObject(0).getJSONObject("payload").getJSONObject("fields").getString("title")
    }

    /** Every file the app keeps and what's in it. */
    private fun disk() = listOf(app.noBackupFilesDir, app.filesDir).flatMap { d -> d.walk().filter { it.isFile }.map { it.path to it.readBytes().toList() } }.toMap()

    /** The log-in as [AppViewModel] leaves it before the store comes back. */
    private fun loggedIn(s: Session = account, master: String = MASTER): Aside.Lost? {
        Aside.makeRoom(app)
        store(s, null, master)
        val lost = Aside.waitsFor(app, s) ?: return null
        Aside.wait(app, s, lost)
        return lost
    }

    // @feature:app.lost-key
    @Test
    fun aLostKeyDeletesNothingAndMakesNoStoreOverIt() {
        for (s in listOf(account, profile)) for (missing in listOf(false, true)) {
            clean()
            store(s, "Mine")
            if (missing) File(app.noBackupFilesDir, "device/storage-key").delete() else keystore(8)
            val before = disk()
            assertThrows(LostStoreException::class.java) { DeviceKeys(app).storageKey(db) }
            assertEquals(before, disk())
            assertTrue(Aside.lost(app))
            assertEquals(listOf(0 to true), Aside.list(app).map { it.n to it.owner!!.opens })
            assertEquals(s.userId to s.local, Aside.list(app)[0].owner!!.let { it.userId to it.local })
            Aside.makeRoom(app)
            assertFalse(db.exists())
            assertEquals(listOf(1), Aside.list(app).map { it.n })
            // Room for a new one.
            assertNotNull(DeviceKeys(app).storageKey(db))
        }
    }

    /** A power cut can leave the key's file empty or in part: no other try would open it. */
    // @feature:app.lost-key
    @Test
    fun aDamagedKeyFileIsALostKey() {
        for (left in listOf("", "ks1:", "ks1:QUJ", "ks1:!!", "AAAA")) {
            clean()
            store(profile, "Mine")
            File(app.noBackupFilesDir, "device/storage-key").writeText(left)
            assertTrue(left, Aside.lost(app))
            assertEquals(left, Aside.Came.Back to 1, Aside.open(app, 0, RECOVERY_KEY))
            assertEquals("Mine", title())
        }
    }

    private fun keptMove(user: String) = LocalMoves(DeviceKeys(app).localMoveFile).write(PendingMove("{}", LocalCounts(1, emptyList(), 0, 0), user))

    /** A profile's attachments are nowhere else: they go with its store, unless a kept move that reads needs them. */
    @Test
    fun aProfilesFilesStayWithItBesideAMoveThatDoesntOpen() {
        store(profile, "Only here")
        files("mine")
        keptMove("p1")
        keystore(8)
        assertTrue("still in place: nobody's deletion takes them", Aside.needsFiles(app))
        assertEquals("the move has the place", Aside.Came.Occupied to 1, Aside.open(app, 0, RECOVERY_KEY))
        assertFalse(Aside.needsFiles(app))
        assertEquals("own mine", File(aside, "1/local-files/one.local").readText())
        DeviceKeys(app).localMoveFile.delete()
        assertEquals(Aside.Came.Back to 1, Aside.open(app, 1, RECOVERY_KEY))
        assertEquals("own mine", File(own, "one.local").readText())

        // An account's store went: the files are the move's.
        clean()
        store(account, "Mine")
        files("the move's")
        keptMove("p1")
        keystore(8)
        assertFalse(Aside.needsFiles(app))
        Aside.makeRoom(app)
        assertEquals("own the move's", File(own, "one.local").readText())

        // Only the key's file is gone: the move still reads, and takes its files into the account.
        clean()
        store(profile, "Mine")
        files("the move's")
        keptMove("p1")
        File(app.noBackupFilesDir, "device/storage-key").delete()
        Aside.makeRoom(app)
        assertEquals("own the move's", File(own, "one.local").readText())
    }

    @Test
    fun aLogInThatCouldntBeKeptLeavesTheWayFree() {
        store(account, "Mine")
        keystore(8)
        loggedIn()
        Aside.waitNoMore(app)
        assertFalse(Aside.busy(app))
        Aside.makeRoom(app)
        assertEquals(listOf(1), Aside.list(app).map { it.n })
    }

    @Test
    fun aKeystoreThatFailsForNowMovesNothing() {
        store(account, "Mine")
        val before = disk()
        Vault.testKey = SecretKeySpec(ByteArray(5), "AES")
        assertTrue(runCatching { Aside.makeRoom(app) }.isFailure)
        assertEquals(emptyList<Aside.Lost>(), Aside.list(app))
        assertEquals(before, disk())
    }

    // @feature:app.lost-key
    @Test
    fun aLogInBringsBackWhatWasntSyncedAndTheFiles() {
        store(account, "Not synced")
        files("mine")
        keystore(8)
        assertNotNull(loggedIn())
        val began = Aside.begin(app)
        assertTrue(began.changed)
        assertNull(began.said)
        assertEquals("Not synced", title())
        assertEquals("held mine", File(held, "one.kept").readText())
        assertEquals("own mine", File(own, "one.local").readText())
        assertEquals(account, DeviceKeys(app).session())
        assertFalse(Aside.busy(app))
        assertEquals(emptyList<Aside.Lost>(), Aside.list(app))
        // The log-in's empty store goes only once this one has opened.
        assertTrue(File(aside, "1/fresh/${AppViewModel.DB}").exists())
        Aside.opened(app)
        assertEquals(emptyList<String>(), aside.list()!!.toList())
        assertFalse(Aside.begin(app).changed)
    }

    // @feature:app.lost-key
    @Test
    fun aRecoveryKeyBringsBackAProfileAndAWrongOneChangesNothing() {
        store(profile, "Only here")
        files("mine")
        keystore(8)
        assertEquals(Aside.Came.Wrong to 1, Aside.open(app, 0, "ABCD-EFGH"))
        assertNull(DeviceKeys(app).session())
        assertEquals(listOf(1), Aside.list(app).map { it.n })
        assertEquals(Aside.Came.Back to 1, Aside.open(app, 1, RECOVERY_KEY.lowercase()))
        assertEquals("Only here", title())
        assertEquals(profile, DeviceKeys(app).session())
        assertEquals("own mine", File(own, "one.local").readText())
        for ((path, bytes) in disk()) assertFalse(path, RECOVERY_KEY in String(bytes.toByteArray(), Charsets.ISO_8859_1))
    }

    @Test
    fun aProfileWhoseRecoveryKeyWasNeverShownIsSaidToHaveNoWayBack() {
        store(profile, "Only here", slot = null)
        keystore(8)
        assertFalse(Aside.list(app).single().owner!!.opens)
        assertEquals(Aside.Came.Closed to 1, Aside.open(app, 0, RECOVERY_KEY))
        assertEquals(1, Aside.list(app).single().n)
    }

    @Test
    fun anotherProfileInUseKeepsItsPlace() {
        store(profile, "Only here")
        keystore(8)
        Aside.makeRoom(app)
        store(profile.copy(userId = "p2"), "Newer")
        assertEquals(Aside.Came.Occupied, Aside.open(app, 1, RECOVERY_KEY).first)
        // Signed out of it by its session alone: its tasks still have the place.
        DeviceKeys(app).forget()
        assertEquals(Aside.Came.Occupied, Aside.open(app, 1, RECOVERY_KEY).first)
        assertEquals("Newer", title())
    }

    private fun done() = JSONObject().put("domain", "tasks").put("name", "setDone").put("ids", JSONArray().put("a")).put("done", true)

    /** Killed after each rename, both ways, several times over: the next start ends it, with every file of it. */
    // @feature:app.lost-key
    @Test
    fun stoppedAnywhereItEndsAtTheNextStart() {
        for (s in listOf(account, profile)) {
            var stop = 0
            var steps = -1
            while (steps < 0 || stop <= steps) {
                clean()
                store(s, "Mine")
                files("mine")
                File("${db.path}-wal").writeText("")
                keystore(8)
                var n = 0
                val counts: (String) -> Unit = { if (n++ == stop) throw Stop() }
                fun cut(what: () -> Unit) = try {
                    what()
                    false
                } catch (_: Stop) {
                    true
                }
                Aside.step = counts
                cut { Aside.makeRoom(app) }
                Aside.step = {}
                if (Aside.busy(app)) {
                    // A reminder's action waits: nothing opens a half of it.
                    val action = PendingActions.add(app, done())
                    assertFalse(runBlocking(Dispatchers.IO) { ReminderActions.write(app) })
                    PendingActions.remove(app, action.qid)
                }
                Aside.makeRoom(app)
                assertEquals("aside, stopped at $stop", listOf(1), Aside.list(app).map { it.n })
                if (!s.local) assertNotNull(loggedIn())
                Aside.step = counts
                val back = { if (s.local) assertEquals(Aside.Came.Back, Aside.open(app, 1, RECOVERY_KEY).first) else assertNull(Aside.begin(app).said) }
                if (cut(back)) {
                    Aside.step = {}
                    assertTrue(Aside.busy(app))
                    assertNull(Aside.begin(app).said)
                }
                Aside.step = {}
                assertFalse(Aside.busy(app))
                assertEquals("back, stopped at $stop", "Mine", title())
                assertEquals(s, DeviceKeys(app).session())
                assertEquals("held mine", File(held, "one.kept").readText())
                assertEquals("own mine", File(own, "one.local").readText())
                assertEquals(emptyList<Aside.Lost>(), Aside.list(app))
                if (steps < 0) steps = 30
                if (n <= stop) break
                stop++
            }
            assertTrue("every rename was a stop: $stop", stop > 12)
        }
    }

    @Test
    fun onlyItsOwnAccountsLogInOpensIt() {
        store(account, "Mine")
        keystore(8)
        Aside.makeRoom(app)
        assertNull("another user", Aside.waitsFor(app, account.copy(userId = "u2")))
        assertNull("the same id on another server", Aside.waitsFor(app, account.copy(server = "https://b.example")))
        assertNull("a profile", Aside.waitsFor(app, account.copy(local = true)))
        assertNotNull(Aside.waitsFor(app, account.copy(server = "https://A.example/")))
        // Another master key since (started over elsewhere): it stays aside, and that's said.
        assertNotNull(loggedIn(master = OTHER))
        assertEquals(Aside.Said.Closed, Aside.begin(app).said)
        assertFalse(Aside.busy(app))
        assertNull(title())
        assertEquals(listOf(1), Aside.list(app).map { it.n })
    }

    @Test
    fun aStoreTheLogInFilledIsNeverReplaced() {
        store(account, "Old")
        keystore(8)
        Aside.makeRoom(app)
        store(account, "New")
        Aside.wait(app, account, Aside.waitsFor(app, account)!!)
        assertEquals(Aside.Said.Closed, Aside.begin(app).said)
        assertEquals("New", title())
        assertEquals(1, Aside.list(app).size)
    }

    @Test
    fun aWayBackThatFailsWaitsForThePerson() {
        store(account, "Mine")
        keystore(8)
        loggedIn()
        Vault.testKey = SecretKeySpec(ByteArray(5), "AES")
        assertEquals(Aside.Said.Failed, Aside.begin(app).said)
        keystore(8)
        // Closed in the middle of it three times: not tried by itself any more.
        val back = File(aside, "back")
        back.writeText(JSONObject(back.readText()).put("tries", 3).toString())
        assertEquals(Aside.Said.Failed, Aside.begin(app).said)
        assertTrue(runCatching { Aside.makeRoom(app) }.isFailure)
        Aside.again(app)
        assertNull(Aside.begin(app).said)
        assertEquals("Mine", title())

        // Or on without it: it stays.
        clean()
        store(account, "Mine")
        keystore(8)
        loggedIn()
        Aside.without(app)
        assertFalse(Aside.begin(app).changed)
        assertNull(title())
        assertEquals(1, Aside.list(app).size)
    }

    @Test
    fun aLogInThatDidntHoldBringsNothingBack() {
        store(account, "Mine")
        keystore(8)
        loggedIn()
        DeviceKeys(app).forget()
        assertNull(Aside.begin(app).said)
        assertFalse(Aside.busy(app))
        assertEquals(1, Aside.list(app).size)
    }

    // @feature:app.lost-key
    @Test
    fun aDeletionTakesOnlyWhatItSays() {
        store(profile, "Older")
        files("older")
        keystore(8)
        Aside.makeRoom(app)
        store(account, "Newer")
        keystore(9)
        assertEquals(listOf(0, 1), Aside.list(app).map { it.n })
        Aside.makeRoom(app)
        assertEquals(listOf(2, 1), Aside.list(app).map { it.n })
        assertEquals(Aside.With(goes = 1, stays = 1), Aside.with(app, account))
        assertEquals(Aside.With(stays = 2), Aside.with(app, account.copy(server = "https://b.example")))

        Aside.removeOf(app, account)
        assertTrue("a log-out waits for no big folder", File(aside, "gone-2/${AppViewModel.DB}").exists())
        Aside.sweep(app)
        assertFalse(File(aside, "gone-2").exists())
        assertEquals(listOf("p1"), Aside.list(app).map { it.owner!!.userId })
        assertEquals("own older", File(aside, "1/local-files/one.local").readText())
        Aside.remove(app, 1)
        assertEquals(emptyList<String>(), aside.list()!!.toList())
    }

    @Test
    fun theOneInPlaceIsDeletedToo() {
        store(profile, "Mine")
        keystore(8)
        Aside.remove(app, 0)
        assertFalse(db.exists())
        assertEquals(emptyList<Aside.Lost>(), Aside.list(app))
        assertNull(DeviceKeys(app).session())
    }

    @Test
    fun theWayBackFollowsTheStoreAndGoesWithIt() {
        store(account, "Mine")
        val keys = DeviceKeys(app)
        val f = File(app.noBackupFilesDir, "device/way-back")
        val first = f.readText()
        fun again() = SqliteStore.open(db.path, keys.keptKey()!!, DeviceKeys.random32()).use { keys.keepWayBack(it, keys.keptKey()!!, account) }
        again()
        assertEquals("nothing changed", first, f.readText())
        val (sealed, copy) = binding("u1", OTHER)
        SqliteStore.open(db.path, keys.keptKey()!!, DeviceKeys.random32()).use {
            for ((k, v) in listOf("sealedMasterKey" to sealed, "sessionKeyCopy" to copy)) ask(it, JSONObject().put("op", "setMeta").put("key", k).put("value", v))
        }
        again()
        assertFalse(first == f.readText())
        keys.forget()
        assertTrue("an automatic sign-out keeps it", f.exists())
        keys.save(account)
        keys.forget(data = true)
        again()
        assertFalse("nothing writes it again after a log-out", f.exists())
    }

    /** A background run finds the key gone: it opens nothing and changes nothing, and the action waits. */
    @Test
    fun aBackgroundRunLeavesALostStoreAlone() {
        store(profile, "Mine")
        File(app.noBackupFilesDir, "device/storage-key").delete()
        PendingActions.add(app, done())
        val before = disk()
        assertFalse(runBlocking(Dispatchers.IO) { ReminderActions.write(app) })
        assertEquals(before.keys, disk().keys)
        assertEquals(before[db.path], disk()[db.path])
        assertTrue(PendingActions.all(app).isNotEmpty())
    }

    /** Everything kept for whoever has the place: attachments, photos of new tasks, a button's tap, the new task being typed. */
    private fun extras(): String {
        files("mine")
        File(app.filesDir, "taken").mkdirs()
        File(app.filesDir, "taken/photo").writeText("a photo")
        DeviceKeys(app).writeSealed(File(app.noBackupFilesDir, KeptDrafts.FILE), "a draft")
        DeviceKeys(app).writeSealed(File(app.noBackupFilesDir, CardLines.FILE), "a line")
        DeviceKeys(app).writeSealed(File(app.noBackupFilesDir, PickedNotes.FILE), "a picked file")
        return PendingActions.add(app, done()).qid
    }

    private fun extrasAre(there: Boolean, tap: String) {
        assertEquals(there, File(held, "one.kept").exists())
        assertEquals(there, File(own, "one.local").exists())
        assertEquals(there, File(app.filesDir, "taken/photo").exists())
        assertEquals(there, File(app.noBackupFilesDir, KeptDrafts.FILE).exists())
        assertEquals(there, File(app.noBackupFilesDir, CardLines.FILE).exists())
        assertEquals(there, File(app.noBackupFilesDir, PickedNotes.FILE).exists())
        assertEquals(if (there) listOf(tap) else emptyList<String>(), PendingActions.all(app).map { it.qid })
    }

    private val other = Session("https://a.example", "bob@example.org", "u2", "token-b")

    private val shares = KeptShares { File(app.noBackupFilesDir, KeptShares.DIR) }

    /** Shared for [user] (null: nobody with an account) in an earlier run of the app, and not saved yet. */
    private fun shared(id: String, user: String?) {
        shares.begin(id)
        val file = KeptShares.Incoming("scan.pdf", null) { "pdf of $id".byteInputStream() }
        assertNotNull(shares.keep(id, user, "Shared $id", "", 1, listOf(file), first = { false }))
        shares.loggedOut()
    }

    private fun sharesHere() = shares.load().map { it.id }.sorted()

    /** A's shares and quick adds wait while B logs in and out; what was B's goes, and how often a core died on it. */
    // @feature:app.lost-key @feature:capture.share-target
    @Test
    fun whatWaitsForWhoWasSetAsideStaysWhenAnotherLogsOut() {
        val died = app.getSharedPreferences("ensydo-quick-adds-died", 0)
        store(account, "Another's")
        shared("a", "u1")
        assertEquals(QuickAdds.Kept.Kept, QuickAdds.add(app, "Of A", "", "", 1, id = "quick-a"))
        QuickAdds.died(app, listOf("quick-a"))
        assertTrue(Aside.setAside(app))
        assertEquals("an account's names it, and stays where it is", listOf("a"), sharesHere())
        store(other, "Theirs", OTHER)
        val vm = vm()
        until("open") { vm.states.value.phase != Phase.Starting }
        assertEquals("u2", vm.states.value.session?.userId)
        shared("b", "u2")
        shared("nobody", null)
        assertEquals(QuickAdds.Kept.Kept, QuickAdds.add(app, "Of B", "", "", 1, id = "quick-b"))
        QuickAdds.died(app, listOf("quick-b"))
        vm.forgetHere(gone = OldCopy.What.Data)
        until("B's are gone") { sharesHere() == listOf("a") && !died.contains("quick-b") }
        settled()
        assertEquals(listOf("a"), sharesHere())
        assertEquals(setOf("quick-a"), died.all.keys)
        assertEquals(setOf("quick-a"), app.getSharedPreferences("ensydo-quick-adds", 0).all.keys)
        QuickAdds.clear(app, all = true)
        assertTrue(died.all.isEmpty())
    }

    /** What was shared to a profile without an account names nobody: it goes aside with the profile, and comes back with it. */
    // @feature:app.lost-key @feature:capture.share-target
    @Test
    fun aProfilesSharesGoAsideWithIt() {
        store(profile, "Only here", slot = null)
        shared("p", null)
        shared("a", "u1")
        // One that came in now, for whoever is signing in, isn't the profile's.
        shares.begin("now")
        assertNotNull(shares.keep("now", null, "Now", "", 2, emptyList(), first = { false }))
        assertTrue(Aside.setAside(app))
        assertEquals(listOf("a", "now"), sharesHere())
        assertEquals(Aside.Came.Back, Aside.open(app, 1, "").first)
        assertEquals(listOf("a", "now", "p"), sharesHere())
        assertEquals("pdf of p", shares.load().single { it.id == "p" }.files.single().file.readText())
    }

    /** B logs in over A's tasks and out again; then A logs in: all of it is there, the unsent work too. */
    // @feature:app.lost-key
    @Test
    fun anothersStoreGoesAsideWithItsKeyAndComesBackWithItsLogIn() {
        store(account, "Not sent")
        val tap = extras()
        assertTrue(Aside.setAside(app))
        assertFalse(db.exists())
        extrasAre(false, tap)
        assertNull(DeviceKeys(app).session())
        val kept = Aside.list(app).single()
        assertTrue(kept.kept && kept.owner!!.opens)
        assertFalse("no session of it stays", File(aside, "1/session").exists())
        SqliteStore.open(File(aside, "1/${AppViewModel.DB}").path, DeviceKeys(app).keptKey(File(aside, "1/storage-key"))!!, DeviceKeys.random32()).use {
            assertTrue("nothing opens its master key without its log-in", ask(it, JSONObject().put("op", "getMeta").put("key", "sealedMasterKey")).let { a -> a.isNull("value") || a.getString("value").isEmpty() })
        }
        // A tap doesn't open an account's.
        assertEquals(Aside.Came.Closed, Aside.open(app, 1, "").first)

        store(other, "Theirs", OTHER)
        assertFalse(DeviceKeys(app).keptKey() == DeviceKeys(app).keptKey(File(aside, "1/storage-key")))
        assertNull(Aside.waitsFor(app, other))
        assertEquals(Aside.With(kept = 1), Aside.with(app, other))
        // B's log-out.
        Aside.removeOf(app, other)
        DeviceKeys(app).forget(data = true)
        app.noBackupFilesDir.listFiles()!!.filter { it.name.startsWith(AppViewModel.DB) }.forEach { it.delete() }
        assertEquals(listOf("u1"), Aside.list(app).map { it.owner!!.userId })

        assertNotNull(loggedIn())
        assertNull(Aside.begin(app).said)
        assertEquals("Not sent", title())
        assertEquals("u1", DeviceKeys(app).session()!!.userId)
        extrasAre(true, tap)
        assertEquals(emptyList<Aside.Lost>(), Aside.list(app))
    }

    /** A profile without an account has no log-in: a tap opens it, once the place is free. */
    // @feature:app.lost-key
    @Test
    fun aProfileSetAsideOpensWithATap() {
        store(profile, "Only here", slot = null)
        val tap = extras()
        assertTrue(Aside.setAside(app))
        store(other, "Theirs", OTHER)
        assertEquals(Aside.Came.Occupied, Aside.open(app, 1, "").first)
        assertEquals("Theirs", title())
        DeviceKeys(app).forget(data = true)
        app.noBackupFilesDir.listFiles()!!.filter { it.name.startsWith(AppViewModel.DB) }.forEach { it.delete() }
        assertEquals(Aside.Came.Back, Aside.open(app, 1, "").first)
        assertEquals("Only here", title())
        assertEquals(profile, DeviceKeys(app).session())
        extrasAre(true, tap)
    }

    /** Whatever would leave tasks nothing opens, or replace a copy, changes nothing. */
    // @feature:app.lost-key
    @Test
    fun inDoubtNothingIsSetAside() {
        // One of the same account is aside already.
        store(account, "First")
        assertTrue(Aside.setAside(app))
        store(account, "Second")
        assertFalse(Aside.setAside(app))
        assertEquals("Second", title())
        assertEquals("u1", DeviceKeys(app).session()!!.userId)
        assertEquals(1, Aside.list(app).size)
        // The same ID on another server is another owner.
        clean()
        store(account, "First")
        assertTrue(Aside.setAside(app))
        store(account.copy(server = "https://b.example"), "Second")
        assertTrue(Aside.setAside(app))
        assertEquals(2, Aside.list(app).size)
        // Nobody can say whose.
        clean()
        store(account, "Mine")
        DeviceKeys(app).forget()
        File(app.noBackupFilesDir, "device/way-back").delete()
        assertFalse(Aside.setAside(app))
        assertEquals("Mine", title())
        // A Start syncing under way.
        clean()
        store(profile, "Mine")
        keptMove("p1")
        assertFalse(Aside.setAside(app))
        assertEquals("Mine", title())
        assertEquals(profile, DeviceKeys(app).session())
    }

    /** Killed after each rename: the next start ends it, with every file and the tap once. */
    // @feature:app.lost-key
    @Test
    fun settingAsideStoppedAnywhereEndsAtTheNextStart() {
        for (s in listOf(account, profile)) {
            var stop = 0
            while (true) {
                clean()
                for (e in PendingActions.all(app)) PendingActions.remove(app, e.qid)
                listOf(File(app.filesDir, "taken"), File(app.noBackupFilesDir, KeptDrafts.FILE)).forEach { it.deleteRecursively() }
                store(s, "Mine")
                val tap = extras()
                shared("one", null)
                shared("two", null)
                var n = 0
                val counts: (String) -> Unit = { if (n++ == stop) throw Stop() }
                Aside.step = counts
                val cut = try {
                    Aside.setAside(app)
                    if (s.local) Aside.open(app, 1, "") else loggedIn().also { Aside.begin(app) }
                    false
                } catch (_: Stop) {
                    true
                }
                Aside.step = {}
                assertNull(Aside.begin(app).said)
                if (db.exists() && title() == null || !db.exists()) {
                    if (s.local) assertEquals("$stop", Aside.Came.Back, Aside.open(app, 1, "").first) else if (Aside.waitsFor(app, s) != null) {
                        assertNotNull(loggedIn())
                        assertNull(Aside.begin(app).said)
                    }
                }
                assertEquals("stopped at $stop", "Mine", title())
                extrasAre(true, tap)
                assertEquals("stopped at $stop", listOf("one", "two"), sharesHere())
                assertEquals(s.userId, DeviceKeys(app).session()!!.userId)
                assertEquals(emptyList<Aside.Lost>(), Aside.list(app))
                if (!cut) break
                stop++
            }
            assertTrue("every rename was a stop: $stop", stop > 12)
        }
    }

    // The app itself.

    // @feature:settings.local-delete
    @Test
    fun deleteEverythingTakesWhatWasSetAsideAndALogOutDoesnt() {
        store(account, "Another's")
        shared("a", "u1")
        assertTrue(Aside.setAside(app))
        store(profile, "Mine")
        val vm = vm()
        until("open") { vm.states.value.phase == Phase.Ready }
        until("unlocked") { File(app.noBackupFilesDir, "device/way-back").exists() }
        assertEquals(Aside.With(kept = 1), Aside.with(app, profile))
        settled()
        vm.deleteEverything()
        until("deleted") { vm.states.value.phase == Phase.SignedOut && !vm.states.value.signingIn }
        until("nothing is left") { aside.list().orEmpty().isEmpty() }
        assertFalse(db.exists())
        until("what was shared for them too") { sharesHere().isEmpty() }
        until("not listed") { vm.lost.state.value.stores.isEmpty() }
    }

    /** The store closes on a thread of its own: the start screen may read what's aside before it's deleted, and reads it again after. */
    // @feature:settings.local-delete
    @Test
    fun whatGoesLateLeavesTheStartScreenToo() {
        store(account, "Another's")
        assertTrue(Aside.setAside(app))
        store(profile, "Mine")
        val vm = vm()
        until("open") { vm.states.value.phase == Phase.Ready }
        until("listed") { vm.lost.state.value.kept }
        settled()
        // Nothing set aside can go while this is held.
        synchronized(Aside) {
            vm.deleteEverything()
            until("signed out") { vm.states.value.phase == Phase.SignedOut }
            repeat(5) { settled() }
            assertTrue(vm.lost.state.value.kept)
        }
        until("deleted") { !vm.states.value.signingIn }
        assertEquals(emptyList<Aside.Lost>(), vm.lost.state.value.stores)
    }

    /** Killed between setting aside and the rest: the next start clears what else was theirs, before anybody comes. */
    // @feature:app.lost-key
    @Test
    fun aStartClearsWhatWasLeftOfWhoWasSetAside() {
        val prefs = app.getSharedPreferences("ensydo", 0)
        store(account, "Another's")
        prefs.edit().putString("lastSpace", "theirs").commit()
        assertTrue(Aside.setAside(app))
        assertTrue(Aside.leftTraces(app))
        val vm = vm()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        assertFalse(Aside.leftTraces(app))
        assertNull(prefs.getString("lastSpace", null))
        assertEquals(listOf("u1"), Aside.list(app).map { it.owner!!.userId })
    }

    // @feature:app.lost-key
    @Test
    fun whoMeetsAnothersTasksSetsThemAsideAndStarts() {
        store(account, "Another's")
        // Its session was refused.
        unbindStore(db.path, DeviceKeys(app).keptKey()!!, DeviceKeys.random32())
        DeviceKeys(app).forget()
        val vm = vm()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        settled()
        vm.setOthersAside()
        assertTrue("only once it's in the way", db.exists())
        vm.getStarted()
        until("in the way") { vm.states.value.signInError == "bound" && !vm.states.value.signingIn }
        vm.setOthersAside()
        until("aside") { !vm.states.value.signingIn }
        assertNull(vm.states.value.signInError)
        until("listed") { vm.lost.state.value.kept }
        assertFalse("its page doesn't come up by itself", vm.lost.state.value.page)
        vm.getStarted()
        until("started") { vm.states.value.phase == Phase.Ready }
        assertTrue(vm.states.value.session!!.local)
        assertEquals(listOf("u1"), Aside.list(app).map { it.owner!!.userId })
    }

    private fun settled() = repeat(40) {
        shadowOf(Looper.getMainLooper()).idle()
        Thread.sleep(5)
    }

    private fun vm() = AppViewModel(app).also { vm -> screens += ViewModelStore().also { it.put("app", vm) } }

    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 20_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    // @feature:app.lost-key
    @Test
    fun theAppShowsWhatItCantOpenAndTheRecoveryKeyOpensIt() {
        store(profile, "Only here")
        keystore(8)
        val vm = vm()
        until("its page") { vm.lost.state.value.page }
        assertEquals(Phase.SignedOut, vm.states.value.phase)
        assertTrue("nothing went aside by itself", db.exists() && !File(aside, "1").exists())
        vm.openLost(0, "ABCD-EFGH")
        until("wrong") { !vm.lost.state.value.busy && vm.lost.state.value.problem?.kind == LostData.Kind.Wrong }
        vm.openLost(1, RECOVERY_KEY)
        until("open") { vm.states.value.phase == Phase.Ready }
        assertEquals("p1", vm.states.value.session!!.userId)
        until("aside is empty") { aside.list()!!.isEmpty() }
        until("its page is gone") { !vm.lost.state.value.busy && !vm.lost.state.value.page }
    }

    // @feature:app.lost-key
    @Test
    fun getStartedPutsItAsideAndItStaysListed() {
        store(profile, "Only here")
        // Only the key's file: the session still reads, and must open no empty store under its name.
        File(app.noBackupFilesDir, "device/storage-key").delete()
        val vm = vm()
        until("its page") { vm.lost.state.value.page }
        assertFalse(vm.states.value.keptLocal)
        vm.withoutLost()
        assertFalse(vm.lost.state.value.page)
        vm.getStarted()
        until("started") { vm.states.value.phase == Phase.Ready }
        assertFalse(vm.states.value.session!!.userId == "p1")
        assertEquals(listOf("p1"), Aside.list(app).map { it.owner!!.userId })
        until("the new one's way back") { File(app.noBackupFilesDir, "device/way-back").exists() }
    }

    // @feature:app.lost-key
    @Test
    fun theAccountsStoreIsBackBeforeAnythingSyncs() {
        store(account, "Not synced")
        keystore(8)
        loggedIn()
        val vm = vm()
        until("open") { vm.states.value.phase == Phase.Ready }
        until("unlocked") { aside.list()!!.isEmpty() }
        assertEquals("u1", vm.states.value.session!!.userId)
        assertNull(vm.lost.state.value.said)
    }

    /** The session can't be written: the log-in fails, and the next one isn't refused for a store still to come back. */
    @Test
    fun aLogInThatCantBeKeptCanBeTriedAgain() {
        store(account, "Mine")
        keystore(8)
        Aside.makeRoom(app)
        val vm = vm()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        shadowOf(Looper.getMainLooper()).idle()
        Vault.testKey = SecretKeySpec(ByteArray(5), "AES")
        vm.signedIn(AppViewModel.Flow.SignIn(account.server, account.email), AccountNote.SignedIn("u1", "token", null))
        until("said") { vm.states.value.signInError == "device" }
        assertFalse(Aside.busy(app))
        assertEquals(1, Aside.list(app).size)
    }

    @Test
    fun theOldAppsDataWaitsBehindIt() {
        MoveGate.waitFor(app, "u1", account.server)
        store(account, "Newer")
        keystore(8)
        loggedIn()
        assertEquals(Aside.Said.OldToo, Aside.begin(app).said)
        assertEquals("Newer", title())
        assertTrue(MoveGate.waitsFor(app, account))
    }

    private companion object {
        // Made by ensydo-kernel for tests (MoverTest): a master key, and its slot under the recovery key.
        const val MASTER = "y85zb02NmN/Kt5w5XxEHbVff4NtkpE0rE6nkJaHsD90="
        const val RECOVERY_KEY = "ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789"
        const val RECOVERY_SLOT = """{"nonce":"k9GRNO4NMSmjea8JfBKgTzzePJyhAEIM","ciphertext":"8MrUDTvjJHGWnioRC+7nLlSg955P9DZ5UuywbsFGsxNiO46WhItA/wL/dG3hHz8K","labels":2}"""
        val OTHER: String = Base64.encodeToString(ByteArray(32) { 5 }, Base64.NO_WRAP)
    }
}
