package com.ensydo.nativeapp.movein

import android.app.Application
import android.content.Context
import android.os.Looper
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.shared.Vault
import java.io.File
import java.io.IOException
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** What goes from the Capacitor app's data when an account goes here, and what never does (s0w7UGSM). */
// @feature:app.move-in
@RunWith(RobolectricTestRunner::class)
class OldCopyTest {
    private val app: Application = ApplicationProvider.getApplicationContext()

    @Before
    fun moved() {
        MoveGate.forget()
        MoveGate.successor = { true }
        File(app.dataDir, "app_webview").mkdirs()
        MoveGate.settle(app)
    }

    @After
    fun after() {
        MoveGate.forget()
        MoveGate.successor = { false }
    }

    private fun meta(vararg keys: String) = keys.map { JSONObject().put("key", it).put("value", "v-$it") }

    private fun FakeOldData.user(id: String) {
        table("ensydo-$id", "records", listOf(JSONObject().put("id", "a").put("dirty", true).put("sealed", "x")))
        table("ensydo-$id", "files", listOf(JSONObject().put("id", "f").put("keep", true)))
        table("ensydo-$id", "meta", meta("localKey", "localKeyMk", "sealedMasterKey", "sessionKeyCopy", "cursors"))
        dbs["ensydo-$id-ai"] = LinkedHashMap()
        dbs["ensydo-$id-meaning"] = LinkedHashMap()
    }

    /** u1 signed in, and beside them a profile that was left and one on its way into an account. */
    private fun old() = FakeOldData().apply {
        local["ensydo:me"] = """{"id":"u1"}"""
        local["ensydo:me-private"] = "{}"
        local["ensydo:token"] = "t"
        local["ensydo:token-ks"] = "ks1:t"
        local["ensydo:last-email"] = "ada@example.org"
        local["ensydo:feedback-threads"] = "[]"
        local["ensydo:theme"] = "dark"
        local["ensydo:local-left"] = """{"id":"p1","local":true}"""
        local["ensydo:move"] = "{}"
        user("u1")
        user("p1")
        user("u12")
        dbs["pending-move"] = LinkedHashMap()
    }

    /** The old app's own files, its preferences one of them. */
    private fun native(): List<File> {
        app.getSharedPreferences("ensydo-native", Context.MODE_PRIVATE).edit().putString("local", "Pay rent, snoozed").commit()
        return listOf("native/snapshot.json", "native/queue.json", "shared/pending.json", "picked/1-photo.jpg").map { File(app.filesDir, it) }
            .plus(File(app.cacheDir, "shared/list.pdf")).onEach { it.parentFile!!.mkdirs(); it.writeText("[]") }
    }

    private fun prefs() = app.getSharedPreferences("ensydo-native", Context.MODE_PRIVATE).all.keys

    private fun ask(user: String, what: OldCopy.What) = OldCopy.ask(app, user, what)
    private fun run(old: OldData) = runBlocking { OldCopy.run(app, { use -> use(old) }, written = 0) }
    private fun asked() = MoveGate.dir(app).list().orEmpty().filter { it.startsWith("forget-") }

    /** Everything of [o], to compare. */
    private fun all(o: FakeOldData) = o.local.toMap() to o.dbs.mapValues { (_, t) -> t.mapValues { (_, r) -> r.map { it.toString() } } }

    @Test
    fun aLogOutTakesThatAccountOnly() {
        val old = old()
        val (_, before) = all(old)
        val files = native()
        MoveGate.settle(app)
        ask("u1", OldCopy.What.Data)
        assertTrue(run(old))
        assertEquals(setOf("ensydo:last-email", "ensydo:theme", "ensydo:local-left", "ensydo:move"), old.local.keys)
        assertEquals(before.filterKeys { it !in setOf("ensydo-u1", "ensydo-u1-ai", "ensydo-u1-meaning") }, all(old).second)
        assertTrue(files.none { it.exists() })
        assertEquals(emptySet<String>(), prefs())
        assertEquals(emptyList<String>(), asked())
        // The marker of the move itself stays: it isn't moved in again.
        MoveGate.forget()
        assertTrue(MoveGate.settled(app))
    }

    @Test
    fun aDeletedAccountsAddressGoesToo() {
        val old = old()
        ask("u1", OldCopy.What.Account)
        assertTrue(run(old))
        assertFalse("ensydo:last-email" in old.local)
    }

    /** Someone else signed in here later: their log-out has nothing to do with the old data. */
    @Test
    fun anotherAccountsLogOutTakesNothing() {
        val old = old()
        val before = all(old)
        val files = native()
        ask("u2", OldCopy.What.Account)
        ask("u2", OldCopy.What.Keys)
        assertTrue(run(old))
        assertEquals(before, all(old))
        assertTrue(files.all { it.exists() })
        assertEquals(setOf("local"), prefs())
    }

    /** The old data waits for u1 to sign in again: nobody who signs out meanwhile takes it, nor ends the waiting. */
    @Test
    fun whileItWaitsForItsAccountNobodyElseTakesIt() {
        File(MoveGate.dir(app), "done").delete()
        MoveGate.forget()
        MoveGate.waitFor(app, "u1", "https://a.example")
        assertTrue(MoveGate.settled(app))
        val old = old()
        val before = all(old)
        // u1 too: at another server the same ID is another account, and signed in at this one it wouldn't wait.
        for (user in listOf("u2", "p2", "u1")) for (what in OldCopy.What.entries) ask(user, what)
        assertEquals(emptyList<String>(), asked())
        assertTrue(run(old))
        assertEquals(before, all(old))
        assertTrue(MoveGate.waitsFor(app, Session("https://a.example", "ada@example.org", "u1", "t")))
    }

    /** "Delete everything" of a profile that was left while nobody was signed in. */
    @Test
    fun aLeftProfileGoesWhenItsTheOneDeleted() {
        val old = old().apply { local.remove("ensydo:me") }
        ask("p1", OldCopy.What.Data)
        assertTrue(run(old))
        assertFalse("ensydo:local-left" in old.local)
        assertFalse("ensydo-p1" in old.dbs)
        assertTrue("ensydo-u1" in old.dbs)
        assertTrue("pending-move" in old.dbs)
    }

    /** A session the server refused: its keys go, all of its tasks and the storage key's copy stay. */
    @Test
    fun aRefusedSessionTakesItsKeysOnly() {
        val old = old()
        val (values, dbs) = all(old)
        val files = native()
        MoveGate.settle(app)
        ask("u1", OldCopy.What.Keys)
        assertTrue(run(old))
        assertEquals(values - "ensydo:token" - "ensydo:token-ks", all(old).first)
        val meta = old.dbs["ensydo-u1"]!!["meta"]!!.map { it.getString("key") }
        assertEquals(listOf("cursors", "localKey", "localKeyMk"), meta)
        fun rest(of: Map<String, Map<String, List<String>>>) = of.mapValues { (db, t) -> if (db == "ensydo-u1") t - "meta" else t }
        assertEquals(rest(dbs), rest(all(old).second))
        assertTrue(files.all { it.exists() })
    }

    /** Its key is the only one there is. */
    @Test
    fun aLocalProfilesKeysNeverGoAlone() {
        val old = old().apply { local["ensydo:me"] = """{"id":"u1","local":true}""" }
        val before = all(old)
        ask("u1", OldCopy.What.Keys)
        assertTrue(run(old))
        assertEquals(before, all(old))
    }

    /** It failed or the process died: the request is still on the disk and the next run finishes it. */
    @Test
    fun whatFailedIsDoneTheNextTime() {
        val old = old()
        ask("u1", OldCopy.What.Data)
        old.before = { op, _ -> if (op == "forget") throw OldDataException("gone") }
        assertFalse(run(old))
        old.before = { op, _ -> if (op == "forget") throw IOException("full") }
        assertFalse(run(old))
        // Killed right after the plain values went: nothing there says any more whose the rest is.
        old.before = { op, _ ->
            if (op == "forget") {
                old.local.remove("ensydo:me")
                throw Killed()
            }
        }
        assertThrows(Killed::class.java) { run(old) }
        assertEquals(1, asked().size)
        old.before = { _, _ -> }
        assertTrue(run(old))
        assertFalse("ensydo-u1" in old.dbs)
        assertTrue("ensydo-p1" in old.dbs)
        assertTrue("ensydo:local-left" in old.local)
        assertEquals(emptyList<String>(), asked())
    }

    private class Killed : Error()

    /** The page said it's gone and it isn't. */
    @Test
    fun whatIsStillThereIsntDone() {
        val old = old()
        ask("u1", OldCopy.What.Data)
        val stays = object : OldData {
            override suspend fun ask(op: String, q: JSONObject) = if (op == "forget") null else old.ask(op, q)
        }
        assertFalse(run(stays))
        assertEquals(1, asked().size)
    }

    /** Entries that only the old data has are counted for whose they are, until those are deleted. */
    @Test
    fun whatCouldntBeMovedIsItsOwners() {
        MoveGate.settle(app, 3, "u1")
        assertEquals(3L, OldCopy.onlyThere(app, "u1"))
        assertEquals(0L, OldCopy.onlyThere(app, "u2"))
        ask("u1", OldCopy.What.Keys)
        ask("u2", OldCopy.What.Data)
        assertTrue(run(old()))
        assertEquals(3L, MoveGate.unreadable(app))
        ask("u1", OldCopy.What.Data)
        assertTrue(run(old()))
        assertEquals(0L, MoveGate.unreadable(app))
    }

    /** Nobody could count it, or read whose it is: whoever deletes theirs hears of it, and it doesn't go with another's. */
    @Test
    fun whatNobodyCouldCountIsSaidToo() {
        MoveGate.settle(app, MoveGate.UNKNOWN, "u1")
        assertEquals(MoveGate.UNKNOWN, OldCopy.onlyThere(app, "u1"))
        assertEquals(0L, OldCopy.onlyThere(app, "u2"))
        assertEquals(1L, MoveGate.unreadable(app))
    }

    /** Nobody could read whose it is: every question says it goes too, so it does, and the next one doesn't say it again. */
    @Test
    fun whatNobodyOwnsGoesWithTheNextDeletion() {
        for (me in listOf("{broken", null)) {
            val files = native()
            MoveGate.settle(app, MoveGate.UNKNOWN, MoveGate.ANYONE)
            val old = old().apply { if (me == null) local.remove("ensydo:me") else local["ensydo:me"] = me }
            assertEquals(MoveGate.UNKNOWN, OldCopy.onlyThere(app, "u7"))
            ask("u7", OldCopy.What.Keys)
            assertTrue(run(old))
            assertTrue("a refused session takes no tasks", "ensydo-u1" in old.dbs)
            ask("u7", OldCopy.What.Data)
            assertTrue(run(old))
            // The profile that was left says whose it is: it stays, and so does a move on its way.
            assertEquals(setOf("ensydo-p1", "ensydo-p1-ai", "ensydo-p1-meaning", "pending-move"), old.dbs.keys)
            assertEquals(setOf("ensydo:theme", "ensydo:local-left", "ensydo:move"), old.local.keys)
            assertTrue(files.none { it.exists() })
            assertEquals(0L, OldCopy.onlyThere(app, "u8"))
            assertEquals(0L, MoveGate.unreadable(app))
        }
    }

    /** The one Start syncing had taken out says whose it is too: its tasks may be nowhere else. */
    @Test
    fun aProfileOnItsWayIsntOneThatNobodyOwns() {
        MoveGate.settle(app, MoveGate.UNKNOWN, MoveGate.ANYONE)
        val old = old().apply {
            local["ensydo:me"] = "{broken"
            local["ensydo:move"] = """{"me":{"id":"u12","local":true}}"""
            local["ensydo:typed:ensydo-u12:tab"] = "[]"
        }
        ask("u7", OldCopy.What.Data)
        assertTrue(run(old))
        assertEquals(setOf("ensydo-p1", "ensydo-p1-ai", "ensydo-p1-meaning", "ensydo-u12", "ensydo-u12-ai", "ensydo-u12-meaning", "pending-move"), old.dbs.keys)
        assertTrue("ensydo:typed:ensydo-u12:tab" in old.local)
    }

    /** The first tries just couldn't open it: once it can be read, it's its owner's, and nobody else hears of it. */
    @Test
    fun whoseItIsIsReadLater() {
        MoveGate.settle(app, 4, MoveGate.ANYONE)
        val old = old()
        val before = all(old)
        ask("u2", OldCopy.What.Data)
        assertTrue(run(old))
        assertEquals(before, all(old))
        assertEquals(0L, OldCopy.onlyThere(app, "u2"))
        assertEquals(4L, OldCopy.onlyThere(app, "u1"))
        MoveGate.settle(app, 4, MoveGate.ANYONE)
        assertTrue("without a request too", run(old))
        assertEquals(4L, OldCopy.onlyThere(app, "u1"))
    }

    /** Text it hadn't stored yet: its key says whose, whoever is signed in there. */
    @Test
    fun unstoredTextGoesWithItsOwner() {
        val old = old().apply { for (u in listOf("u1", "p1", "u12")) local["ensydo:typed:ensydo-$u:tab"] = "[]" }
        ask("p1", OldCopy.What.Data)
        assertTrue(run(old))
        assertEquals(setOf("ensydo:typed:ensydo-u1:tab", "ensydo:typed:ensydo-u12:tab"), old.local.keys.filter { "typed" in it }.toSet())
    }

    /** A profile that Start syncing moved into an account: its old copy goes with that account, once all of it is there. */
    @Test
    fun aProfileThatBecameAnAccountGoesWithIt() {
        MoveGate.settle(app, 2, "p1")
        val old = FakeOldData().apply { local["ensydo:me"] = """{"id":"p1","local":true}"""; user("p1"); user("u12") }
        OldCopy.joined(app, "p1")
        assertEquals(emptyList<String>(), asked())
        assertEquals(2L, OldCopy.onlyThere(app, "u1"))
        val moving = DeviceKeys(app).localMoveFile.apply { parentFile!!.mkdirs(); writeText("x") }
        ask("u1", OldCopy.What.Data)
        assertTrue(run(old))
        assertTrue("its tasks are still on their way", "ensydo-p1" in old.dbs)
        assertTrue(moving.delete())
        ask("u1", OldCopy.What.Data)
        assertTrue(run(old))
        assertTrue("someone else's stay", old.dbs.keys.isNotEmpty() && old.dbs.keys.all { it.startsWith("ensydo-u12") })
        assertEquals(emptyMap<String, String>(), old.local)
        assertEquals(setOf("done"), MoveGate.dir(app).list()!!.toSet())
    }

    /** Runs [act] while the folder of the markers takes no new file, as on a full disk; what's in it can be renamed. */
    private fun full(vararg wanted: String, act: () -> Unit) {
        val inTheWay = wanted.map { File(MoveGate.dir(app), "tmp-$it") }
        // (A folder where the file is to be written; not empty, or it would just be deleted.)
        for (f in inTheWay) assertTrue(File(f, "x").mkdirs())
        try {
            act()
        } finally {
            for (f in inTheWay) f.deleteRecursively()
        }
    }

    /** A full disk: the file made for this at the move becomes the request. The session's keys leave one for the rest. */
    @Test
    fun aFullDiskForgetsNoRequest() {
        MoveGate.settle(app, 0, "u1")
        val old = old()
        full("forget-Keys-u1", "forget-Data-u1") {
            ask("u1", OldCopy.What.Keys)
            assertEquals(listOf("forget-Keys-u1"), asked())
            // Both before the first was done: the bigger one takes its place.
            ask("u1", OldCopy.What.Data)
            assertEquals(listOf("forget-Data-u1"), asked())
        }
        MoveGate.settle(app, 0, "u1")
        assertTrue(File(MoveGate.dir(app), "forget-Data-u1").delete())
        ask("u1", OldCopy.What.Keys)
        assertTrue(run(old))
        full("forget-Data-u1") { ask("u1", OldCopy.What.Data) }
        assertEquals(listOf("forget-Data-u1"), asked())
        assertTrue(run(old))
        assertFalse("ensydo-u1" in old.dbs)
        assertEquals(setOf("done"), MoveGate.dir(app).list()!!.toSet())
    }

    /** Not even that: it's done all the same, without a note. */
    @Test
    fun aRequestNobodyCouldNoteIsDoneRightAway() {
        val old = old()
        val request = OldCopy.Asked(File(MoveGate.dir(app), "forget-Data-u1"), OldCopy.What.Data, "u1")
        assertTrue(runBlocking { OldCopy.run(app, { use -> use(old) }, written = 0, unnoted = listOf(request)) })
        assertFalse("ensydo-u1" in old.dbs)
        assertTrue("ensydo-p1" in old.dbs)
    }

    /** An older build of the app came back and was used: what it holds now isn't what was deleted. */
    @Test
    fun aRequestFromBeforeTheOldAppRanAgainIsDropped() {
        val old = old()
        val before = all(old)
        val files = native()
        MoveGate.settle(app)
        ask("u1", OldCopy.What.Data)
        files[0].writeText("[1, 2]")
        assertTrue(run(old))
        assertEquals(before, all(old))
        assertTrue(files.all { it.exists() })
        assertEquals(emptyList<String>(), asked())
        // Joined since. Files that are gone are a run's of this app, cut short: it goes on.
        MoveGate.settle(app)
        ask("u1", OldCopy.What.Data)
        old.before = { op, _ -> if (op == "forget") throw OldDataException("gone") }
        assertFalse(run(old))
        assertTrue(files.none { it.exists() })
        old.before = { _, _ -> }
        assertTrue(run(old))
        assertFalse("ensydo-u1" in old.dbs)
    }

    /** Back to the old app and updated again: what was changed there is nowhere else, so nothing of it can go before it was joined. */
    @Test
    fun whatTheOldAppChangedAfterTheMoveStaysUntilItWasJoined() {
        val old = old()
        val files = native()
        MoveGate.settle(app, 0, "u1")
        assertEquals(0L, OldCopy.onlyThere(app, "u1"))
        files[0].writeText("[1, 2]")
        assertEquals(MoveGate.UNKNOWN, OldCopy.onlyThere(app, "u1"))
        ask("u1", OldCopy.What.Data)
        assertTrue(run(old))
        assertTrue("ensydo-u1" in old.dbs)
        MoveGate.settle(app, 0, "u1")
        ask("u1", OldCopy.What.Data)
        assertTrue(run(old))
        assertFalse("ensydo-u1" in old.dbs)
        assertTrue(files.none { it.exists() })
        assertEquals(0L, OldCopy.onlyThere(app, "u1"))
    }

    /** A request that was never done, and the old app ran since: the next yes is about what's there now. */
    @Test
    fun aNewRequestIsntTheOldOne() {
        val old = old()
        val files = native()
        MoveGate.settle(app)
        ask("u1", OldCopy.What.Data)
        files[0].writeText("[1, 2]")
        MoveGate.settle(app)
        ask("u1", OldCopy.What.Data)
        assertTrue(run(old))
        assertFalse("ensydo-u1" in old.dbs)
    }

    /** On a full disk too: no marker from before becomes it, so it's done right away. */
    @Test
    fun onAFullDiskNoOldMarkerBecomesANewRequest() {
        val files = native()
        MoveGate.settle(app, 0, "u1")
        ask("u1", OldCopy.What.Keys)
        MoveGate.settle(app, 0, "u1")
        files[0].writeText("[1, 2]")
        full("forget-Data-u1") {
            ask("u1", OldCopy.What.Data)
            assertEquals(listOf("forget-Keys-u1"), asked())
        }
        assertTrue(MoveGate.spare(app, "u1").exists())
    }

    /** Before the move is through nobody was signed in here, and an app of its own has no old data. */
    @Test
    fun nothingIsAskedBeforeTheMoveOrWithoutTheOldApp() {
        MoveGate.dir(app).deleteRecursively()
        MoveGate.forget()
        ask("u1", OldCopy.What.Data)
        assertEquals(emptyList<String>(), asked())
        MoveGate.settle(app)
        MoveGate.successor = { false }
        ask("u1", OldCopy.What.Data)
        ask("", OldCopy.What.Data)
        assertEquals(emptyList<String>(), asked())
    }

    /** An ID with characters no file name has. */
    @Test
    fun anyIdIsAskedFor() {
        val old = FakeOldData().apply { local["ensydo:me"] = """{"id":"a/b-c.d"}"""; user("a/b-c.d") }
        ask("a/b-c.d", OldCopy.What.Data)
        assertTrue(run(old))
        assertEquals(emptySet<String>(), old.dbs.keys)
    }

    private fun until(what: String, test: () -> Boolean) {
        val end = System.currentTimeMillis() + 20_000
        while (!test()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(20)
        }
    }

    /** A profile on this phone only, open in the app. */
    private fun withProfile(test: (AppViewModel, String) -> Unit) {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        val store = ViewModelStore()
        try {
            val vm = ViewModelProvider.create(store, viewModelFactory { initializer { AppViewModel(app) } })[AppViewModel::class]
            until("signed out") { vm.states.value.phase == Phase.SignedOut }
            vm.getStarted()
            until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.inboxId != null }
            test(vm, vm.states.value.session!!.userId)
        } finally {
            store.clear()
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue(ReminderActions.closing.await(System.nanoTime() + 5_000_000_000L))
            Vault.testKey = null
        }
    }

    // @feature:settings.local-delete
    @Test
    fun deleteEverythingAsksForTheOldDataToo() = withProfile { vm, id ->
        // What a second move replaced goes too.
        val before = File(MoveGate.dir(app), MoveGate.BEFORE).apply { writeText("sealed") }
        vm.deleteEverything()
        until("deleted") { vm.states.value.phase == Phase.SignedOut && !vm.states.value.signingIn }
        assertFalse(before.exists())
        assertEquals(listOf("forget-Data-$id"), asked())
    }

    /** Start syncing only takes the profile out of its store, to move it into an account: nobody deleted it. */
    // @feature:sync.start
    @Test
    fun aProfileOnItsWayIntoAnAccountKeepsItsOldData() = withProfile { vm, id ->
        vm.startSyncing()
        until("moved out") { vm.states.value.phase == Phase.SignedOut && vm.states.value.localMoving && !vm.states.value.signingIn && !vm.states.value.localMoveBusy }
        assertEquals(emptyList<String>(), asked())
        assertTrue(File(MoveGate.dir(app), "joined-$id").exists())
    }
}
