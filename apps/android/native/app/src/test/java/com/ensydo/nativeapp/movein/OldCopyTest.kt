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
        assertEquals(3L, MoveGate.unreadable(app, "u1"))
        assertEquals(0L, MoveGate.unreadable(app, "u2"))
        ask("u1", OldCopy.What.Keys)
        ask("u2", OldCopy.What.Data)
        assertTrue(run(old()))
        assertEquals(3L, MoveGate.unreadable(app))
        ask("u1", OldCopy.What.Data)
        assertTrue(run(old()))
        assertEquals(0L, MoveGate.unreadable(app))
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
        vm.deleteEverything()
        until("deleted") { vm.states.value.phase == Phase.SignedOut && !vm.states.value.signingIn }
        assertEquals(listOf("forget-Data-$id"), asked())
    }

    /** Start syncing only takes the profile out of its store, to move it into an account: nobody deleted it. */
    // @feature:sync.start
    @Test
    fun aProfileOnItsWayIntoAnAccountKeepsItsOldData() = withProfile { vm, _ ->
        vm.startSyncing()
        until("moved out") { vm.states.value.phase == Phase.SignedOut && vm.states.value.localMoving && !vm.states.value.signingIn && !vm.states.value.localMoveBusy }
        assertEquals(emptyList<String>(), asked())
    }
}
