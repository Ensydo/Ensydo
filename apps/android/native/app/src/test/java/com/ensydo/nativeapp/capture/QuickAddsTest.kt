package com.ensydo.nativeapp.capture

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.ListenableWorker
import androidx.work.testing.TestListenableWorkerBuilder
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.BuildConfig
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.LocalCounts
import com.ensydo.nativeapp.core.LocalMoves
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.PendingMove
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.reminders.Notices
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.reminders.ReminderWork
import com.ensydo.shared.Vault
import java.io.File
import java.util.concurrent.CountDownLatch
import javax.crypto.KeyGenerator
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** What's typed over other apps, between the card and the core: sealed, for its own account, once. */
@RunWith(RobolectricTestRunner::class)
class QuickAddsTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val sent = mutableListOf<String>()

    private val app = object : ReminderActions.Live {
        override fun reminder(event: JSONObject) = Unit
        override fun quick(id: String, user: String, event: JSONObject) {
            synchronized(sent) { sent += id }
        }
    }

    @Before
    fun setUp() {
        newKey()
        WorkManagerTestInitHelper.initializeTestWorkManager(c)
        off {
            Notices.clear(c)
            QuickAdds.clear(c, all = true)
        }
        QuickAdds.restarted()
        QuickAdds.release()
        signIn("anna")
    }

    @After
    fun tearDown() {
        ReminderActions.live = null
        ReminderActions.liveClosed()
        QuickAdds.release()
        off { QuickAdds.clear(c, all = true) }
    }

    private fun newKey() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    }

    private fun <T> off(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    private fun signIn(user: String) = off { DeviceKeys(c).save(Session("https://example.com", "$user@example.com", user, "token")) }

    private fun add(title: String, at: Long = 1) = off { QuickAdds.add(c, title, "", "", at) }

    /** As the app's log-out does it. */
    private fun logOut() {
        DeviceKeys(c).forget()
        AppViewModel.signedOutHere(c as Application, c.getSharedPreferences("quick-test", 0)) {}
    }

    private fun waiting() = off { QuickAdds.waiting(c) }

    /** Whether any is on disk, whoever's. */
    private fun onDisk() = c.getSharedPreferences("ensydo-quick-adds", 0).all.isNotEmpty()

    /** Everything the app keeps on disk, as text. */
    private fun disk() = File(c.applicationInfo.dataDir).walk().filter { it.isFile }.joinToString("\n") { it.readText() }

    // @feature:capture.quick-add-over-apps
    @Test
    fun itsTheCoresEventSealedOnDisk() {
        assertEquals(QuickAdds.Kept.Kept, off { QuickAdds.add(c, "Second secret", "more", "https://example.com/a", 9) })
        add("First", at = 3)
        val (first, second) = waiting()
        assertEquals("First", first.event.getString("title"))
        assertFalse(first.event.has("body") || first.event.has("link"))
        val e = second.event
        assertEquals(listOf("add", "quick", "Second secret", "more", "https://example.com/a", second.id), listOf("feature", "event", "title", "body", "link", "id").map(e::getString))
        assertEquals(9, e.getLong("now"))
        assertFalse(disk().contains("Second secret"))
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun aKeystoreThatCantSealKeepsNothing() {
        // A key AES-GCM refuses.
        Vault.testKey = javax.crypto.spec.SecretKeySpec(ByteArray(5), "AES")
        val kept = runCatching { add("A secret") }.getOrNull()
        assertTrue("$kept", kept != QuickAdds.Kept.Kept)
        assertFalse(onDisk())
        assertFalse(disk().contains("A secret"))
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun signingOutTakesThemAway() {
        add("Buy milk")
        off { logOut() }
        assertFalse(onDisk())
        assertEquals(QuickAdds.Kept.SignedOut, add("Too late"))
        assertFalse(onDisk())
    }

    /** One on its way to the disk while the account signs out is cleared with the rest, or not kept. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun oneSavedWhileSigningOutIsntLeftBehind() {
        repeat(20) {
            signIn("anna")
            val go = CountDownLatch(1)
            val typing = Thread {
                go.await()
                repeat(5) { QuickAdds.add(c, "Buy milk", "", "", 1) }
            }.apply { start() }
            off {
                go.countDown()
                logOut()
            }
            typing.join()
            assertFalse(onDisk())
        }
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun anotherAccountNeverGetsIt() {
        add("Anna's")
        signIn("ben")
        assertTrue(waiting().isEmpty())
        ReminderActions.live = app
        // Nothing left for him: no job comes back for it.
        assertTrue(off { ReminderActions.write(c) } && !off { QuickAdds.any(c) })
        assertTrue(sent.isEmpty())
        // Anna's session had merely ended: hers is there after her log-in.
        signIn("anna")
        assertEquals("Anna's", waiting().single().event.getString("title"))
    }

    /** Opened, but no task in it: Start syncing doesn't wait for it for good. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun oneWithNoTaskInItGoes() {
        add("Buy milk")
        val broken = listOf("no json", "{}", "{\"user\":\"anna\"}").withIndex().associate { "broken${it.index}" to Vault.seal(it.value) }
        c.getSharedPreferences("ensydo-quick-adds", 0).edit().apply { broken.forEach(::putString) }.commit()
        assertEquals("Buy milk", waiting().single().event.getString("title"))
        assertEquals(1, c.getSharedPreferences("ensydo-quick-adds", 0).all.size)
    }

    /** A backup of another phone, a lost Keystore key: it can never be opened again. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun oneThisPhonesKeyCantOpenGoes() {
        add("Buy milk")
        newKey()
        signIn("anna")
        assertTrue(waiting().isEmpty())
        assertFalse(onDisk())
    }

    /** The app's core gets each once, and it's on disk until it's written; one not written is sent again. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun itsOnDiskUntilTheAppsCoreWroteIt() {
        ReminderActions.live = app
        add("Buy milk")
        val id = waiting().single().id
        off { ReminderActions.write(c) }
        off { ReminderActions.write(c) }
        assertEquals(listOf(id), sent)
        ReminderActions.quickEnded(id, written = false)
        off { ReminderActions.write(c) }
        assertEquals(listOf(id, id), sent)
        assertEquals(1, waiting().size)
        ReminderActions.quickEnded(id, written = true)
        val end = System.currentTimeMillis() + 5_000
        while (waiting().isNotEmpty()) {
            check(System.currentTimeMillis() < end) { "timed out" }
            Thread.sleep(10)
        }
    }

    /** The app closed before it wrote it: the next run sends it again. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun anAppThatClosedLeavesItForTheNext() {
        ReminderActions.live = app
        add("Buy milk")
        off { ReminderActions.write(c) }
        ReminderActions.liveClosed()
        off { ReminderActions.write(c) }
        assertEquals(2, sent.size)
    }

    /** The session ended and the password is asked for again: it was told as added, so it's there after that log-in. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun aSessionThatEndedKeepsItForTheNextLogIn() {
        add("Buy milk")
        off {
            DeviceKeys(c).forget()
            Notices.clear(c)
        }
        assertTrue(waiting().isEmpty())
        signIn("anna")
        assertEquals("Buy milk", waiting().single().event.getString("title"))
    }

    /** Written later than typed: the core gets both times, the clock's and the one its dates are read from. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun itsSentWithTheTimeItWasTyped() {
        add("Milk tomorrow", at = 5)
        val sent = waiting().single().sent()
        assertEquals(5, sent.getLong("typed"))
        assertTrue(sent.getLong("now") > System.currentTimeMillis() - 60_000)
    }

    /** The job isn't done with one the app's core only has: that may fail. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun theJobComesBackUntilItsWritten() {
        fun run() = off { TestListenableWorkerBuilder<ReminderWork>(c).build().startWork().get() }
        ReminderActions.live = app
        add("Buy milk")
        val id = waiting().single().id
        assertEquals(ListenableWorker.Result.retry(), run())
        ReminderActions.quickEnded(id, written = false)
        assertEquals(ListenableWorker.Result.retry(), run())
        assertEquals(listOf(id, id), sent)
        off { QuickAdds.remove(c, id) }
        assertEquals(ListenableWorker.Result.success(), run())
    }

    /** One that cores die on rests for a day, so it doesn't end every core that comes next; it's never dropped. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun oneThatCoresDieOnRestsAndStaysKept() {
        add("Buy milk")
        val id = waiting().single().id
        add("Another")
        off { QuickAdds.died(c, listOf(id)) }
        assertEquals("once may be anything", 2, waiting().size)
        off { QuickAdds.died(c, listOf(id)) }
        assertEquals("Another", waiting().single().event.getString("title"))
        assertTrue(off { QuickAdds.any(c) })
        // Start syncing takes it along all the same.
        ReminderActions.live = app
        assertFalse(off { QuickAdds.handOver(c, 0) })
        assertTrue(id in sent)
        QuickAdds.release()
        ReminderActions.liveClosed()
        assertEquals(1, waiting().size)
        val deaths = c.getSharedPreferences("ensydo-quick-adds-died", 0)
        deaths.edit().putString(id, "2 ${System.currentTimeMillis() - 25 * 3_600_000L} ${BuildConfig.VERSION_CODE}").commit()
        assertEquals("tried again the next day", 2, waiting().size)
        deaths.edit().putString(id, "2 ${System.currentTimeMillis()} ${BuildConfig.VERSION_CODE - 1}").commit()
        assertEquals("an update may have mended it", 2, waiting().size)
        off { QuickAdds.remove(c, id) }
        assertTrue(deaths.all.isEmpty())
    }

    /** A core that dies before it begins with one didn't die of it. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun onlyWhatTheCoreHadBegunWithIsCounted() {
        ReminderActions.live = app
        add("First")
        add("Second", at = 2)
        val (first, second) = waiting().map { it.id }
        repeat(2) {
            off { ReminderActions.write(c) }
            ReminderActions.quickReached(first)
            off { ReminderActions.liveDied() }
            ReminderActions.liveClosed()
        }
        assertEquals(listOf(second), waiting().map { it.id })
    }

    /** Start syncing: what's kept goes into the store before it's packed, and nothing more is taken. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun aProfileThatLeavesItsStoreTakesThemAlong() {
        ReminderActions.live = object : ReminderActions.Live {
            override fun reminder(event: JSONObject) = Unit
            override fun quick(id: String, user: String, event: JSONObject) = ReminderActions.quickEnded(id, written = true)
        }
        add("Buy milk")
        assertTrue(off { QuickAdds.handOver(c) })
        assertFalse(onDisk())
        assertEquals(QuickAdds.Kept.Failed, add("Meanwhile"))
        QuickAdds.release()
        assertEquals(QuickAdds.Kept.Kept, add("After"))
    }

    /** A Done tapped before isn't in the store yet: the profile leaves once it is, or it would stay open. */
    // @feature:sync.start
    @Test
    fun aDoneOnItsWayIsWaitedForToo() {
        val reached = java.util.concurrent.CountDownLatch(1)
        ReminderActions.live = object : ReminderActions.Live {
            override fun reminder(event: JSONObject) = reached.countDown()
        }
        off { PendingActions.add(c, JSONObject().put("feature", "reminder").put("event", "done").put("id", "t").put("occ", "2030-01-10").put("now", 1)) }
        assertFalse(off { QuickAdds.handOver(c, 100) })
        assertEquals(0, reached.count)
        // Written: nothing holds the profile any more.
        ReminderActions.liveEnded(written = true)
        assertTrue(off { QuickAdds.handOver(c) })
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun oneThatCantBeWrittenKeepsTheProfileWhereItIs() {
        ReminderActions.live = app
        add("Buy milk")
        assertFalse(off { QuickAdds.handOver(c, 100) })
        assertEquals(1, waiting().size)
    }

    /** A Keystore that fails for now: the task isn't in the store, so the profile doesn't leave without it. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun oneThatDoesntOpenForNowKeepsTheProfileWhereItIs() {
        ReminderActions.live = app
        add("Buy milk")
        c.getSharedPreferences("ensydo-quick-adds", 0).edit().putString("other", "not sealed").commit()
        assertFalse(off { QuickAdds.handOver(c, 100) })
        assertTrue(onDisk())
    }

    /** A Start syncing cut short: the profile's tasks are kept aside, so its store takes none. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun noneForAProfileKeptAside() {
        off {
            val keys = DeviceKeys(c)
            keys.save(Session("", "", "local", "", local = true))
            LocalMoves(keys.localMoveFile).write(PendingMove("bundle", LocalCounts(1, emptyList(), 0, 0), "local"))
        }
        assertEquals(QuickAdds.Kept.Failed, add("Buy milk"))
        off { LocalMoves(DeviceKeys(c).localMoveFile).delete() }
        assertEquals(QuickAdds.Kept.Kept, add("Buy milk"))
    }

    /** The old app's data isn't here yet, and nobody is signed in. */
    private fun moving(then: () -> Unit) {
        off { DeviceKeys(c).forget() }
        MoveGate.forget()
        MoveGate.dir(c).deleteRecursively()
        File(c.dataDir, "app_webview").mkdirs()
        MoveGate.successor = { true }
        try {
            then()
        } finally {
            MoveGate.successor = { false }
            MoveGate.forget()
            MoveGate.dir(c).deleteRecursively()
        }
    }

    /** As the card does it. */
    private fun save(title: String): QuickAdds.Kept {
        val said = java.util.concurrent.SynchronousQueue<QuickAdds.Kept>()
        QuickAdds.save(c, title, "", "", then = said::put)
        return said.poll(10, java.util.concurrent.TimeUnit.SECONDS)!!
    }

    private val home = "https://example.com"

    /** The move of [owner]'s data ends. */
    private fun moved(owner: String?, server: String? = home) = off { MoveGate.settle(c, owner = owner, server = server) }

    private fun offer() = off { QuickAdds.offer(c) }

    private fun logOut(user: String, local: Boolean = false) = off {
        DeviceKeys(c).forget()
        AppViewModel.signedOutHere(c as Application, c.getSharedPreferences("quick-test", 0), session(user, local)) {}
    }

    private fun session(user: String, local: Boolean = false) =
        if (local) Session("", "", user, "", local = true) else Session(home, "$user@example.com", user, "token")

    // @feature:capture.quick-add-over-apps
    @Test
    fun oneTypedDuringTheMoveIsForWhomTheDataWas() = moving {
        assertEquals(QuickAdds.Kept.Later, save("Buy milk"))
        assertFalse(disk().contains("milk"))
        // Each try of the move starts over.
        off { QuickAdds.clear(c) }
        assertEquals(0, waiting().size)
        moved("anna")
        // Another account: nothing says it's there, and its log-out leaves it.
        signIn("bert")
        assertEquals(0, waiting().size)
        assertFalse(off { QuickAdds.any(c) })
        assertEquals(null, offer())
        logOut("bert")
        assertTrue(onDisk())
        // The same ID at another server is another account.
        off { DeviceKeys(c).save(Session("https://other.example", "anna@example.com", "anna", "token")) }
        assertEquals(0, waiting().size)
        assertEquals(null, offer())
        signIn("anna")
        assertEquals("Buy milk", waiting().single().event.getString("title"))
        assertEquals("anna", waiting().single().user)
        // Hers for good: once, and gone with her log-out.
        logOut("anna")
        assertFalse(onDisk())
    }

    /** Nobody was signed in, it couldn't be read who, or it was a profile on this phone that is no more. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun oneNobodySaysWhoseIsAskedAbout() {
        for ((owner, server) in listOf(null to null, MoveGate.ANYONE to null, "old-local" to "", "old-local" to null, "anna" to null)) moving {
            save("Buy milk")
            moved(owner, server)
            signIn("anna")
            assertEquals("$owner", 0, waiting().size)
            assertFalse(off { QuickAdds.any(c) })
            val id = offer()!!
            // Save: once, as hers, with its id.
            assertEquals(QuickAdds.Kept.Kept, off { QuickAdds.add(c, "Buy oat milk", "", "", 1, id) })
            assertEquals(null, offer())
            assertEquals(id, waiting().single().id)
            off { QuickAdds.remove(c, id) }
            assertFalse(onDisk())
        }
    }

    /** The oldest first; the closed card's goes, and no other. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun askedAboutOneAfterTheOther() = moving {
        save("First")
        Thread.sleep(5)
        save("Second")
        moved(null)
        signIn("anna")
        val first = offer()!!
        assertEquals("First", titleOf(first))
        QuickAdds.drop(c, first)
        val second = offer()!!
        assertEquals("Second", titleOf(second))
        // Not now: another start of the app asks again.
        QuickAdds.notNow(second)
        assertEquals(null, offer())
        QuickAdds.restarted()
        assertEquals(second, offer())
        QuickAdds.drop(c, second)
        assertEquals(null, offer())
        assertFalse(onDisk())
    }

    /** What it holds, as the card gets it. */
    private fun titleOf(id: String): String {
        val said = java.util.concurrent.LinkedBlockingQueue<String>()
        QuickAdds.offered(c, id) { said.put(it?.optString("title") ?: "none") }
        return said.poll(10, java.util.concurrent.TimeUnit.SECONDS)!!
    }

    /** Nobody was told of it: it isn't thrown away in silence, and the others are asked about. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun oneItsKeyIsGoneForStays() = moving {
        val key = Vault.testKey
        newKey()
        save("Lost")
        Vault.testKey = key
        save("Buy milk")
        moved(null)
        signIn("anna")
        val id = offer()!!
        assertEquals("Buy milk", titleOf(id))
        QuickAdds.drop(c, id)
        assertEquals(null, offer())
        assertFalse(off { QuickAdds.any(c) })
        assertTrue(onDisk())
    }

    /** Whose the data was can't be read for now: that isn't "nobody's". */
    // @feature:capture.quick-add-over-apps
    @Test
    fun aMarkerThatCantBeReadAsksNobody() = moving {
        save("Buy milk")
        moved("anna")
        val done = File(MoveGate.dir(c), "done")
        val text = done.readText()
        // A folder in its place: reading it fails, whoever runs the test.
        done.delete()
        done.mkdir()
        signIn("bert")
        assertEquals(null, offer())
        assertTrue(waiting().isEmpty())
        logOut("bert")
        assertTrue(onDisk())
        done.delete()
        done.writeText(text)
        signIn("anna")
        assertEquals("Buy milk", waiting().single().event.getString("title"))
    }

    /** The profile the data was of is the one signed in: nothing to ask. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun aLocalProfilesOwnIsAdded() = moving {
        save("Buy milk")
        off { DeviceKeys(c).save(session("local", local = true)) }
        moved("local", null)
        assertEquals("Buy milk", waiting().single().event.getString("title"))
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun nobodysGoesWithALogOutButNotWhenAProfileOnlyLeavesItsStore() = moving {
        save("Buy milk")
        moved(null)
        // Start syncing: the profile's store is packed, then its session goes.
        off { DeviceKeys(c).save(session("local", local = true)) }
        ReminderActions.live = app
        off { QuickAdds.handOver(c, 100) }
        assertEquals(null, offer())
        logOut("local", local = true)
        QuickAdds.release()
        signIn("anna")
        assertTrue(offer() != null)
        logOut("anna")
        assertFalse(onDisk())
    }

    /** The old data waits for its account's log-in: so does what was typed. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun oneTypedDuringTheMoveWaitsWithTheOldData() = moving {
        assertEquals(QuickAdds.Kept.Later, save("Buy milk"))
        off { MoveGate.waitFor(c, "anna", home) }
        signIn("bert")
        assertEquals(0, waiting().size)
        assertEquals(null, offer())
        logOut("bert")
        assertTrue(onDisk())
        // Back with new keys: the old data goes on waiting, and she types it no second time.
        signIn("anna")
        assertEquals("Buy milk", waiting().single().event.getString("title"))
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun deleteEverythingTakesAnothersToo() = moving {
        save("Buy milk")
        moved("anna")
        off { AppViewModel.deletedLocally(c as Application, DeviceKeys(c), File(c.filesDir, "no.db"), move = false) }
        assertFalse(onDisk())
    }
}
