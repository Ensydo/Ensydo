package com.ensydo.nativeapp.watch

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.reminders.Notices
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.shared.Vault
import java.io.File
import java.util.UUID
import javax.crypto.KeyGenerator
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Between the watch and the core: the view goes out once per change, its tasks and ticks are taken once. */
@RunWith(RobolectricTestRunner::class)
class WatchLinkTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val puts = mutableListOf<Pair<JSONObject, Long>>()
    private var here = false
    private var works = true
    private var asked = 0

    private val layer = object : WatchLink.Layer {
        override fun watchHere(c: Context) = here
        override fun put(c: Context, view: String, asked: Long, done: () -> Unit) {
            puts += JSONObject(view) to asked
            if (works) done()
        }
    }

    /** The app's core, open: it keeps nothing to itself here, so what's kept stays on disk. */
    private val app = object : ReminderActions.Live {
        override fun reminder(event: JSONObject) = Unit
        override fun watch() {
            asked++
        }
    }

    @Before
    fun setUp() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        WorkManagerTestInitHelper.initializeTestWorkManager(c)
        c.getSharedPreferences("ensydo-watch", 0).edit().clear().commit()
        off {
            Notices.clear(c)
            QuickAdds.clear(c)
            PendingActions.clear(c)
            DeviceKeys(c).save(Session("https://example.com", "anna@example.com", "anna", "token"))
        }
        QuickAdds.release()
        WatchLink.layer = layer
        WatchLink.pause = {}
        ReminderActions.live = app
    }

    @After
    fun tearDown() {
        WatchLink.layer = Wear
        MoveGate.successor = { it.packageName == "com.ensydo.app" }
        MoveGate.dir(c).deleteRecursively()
        File(c.dataDir, "app_webview").deleteRecursively()
        MoveGate.forget()
        ReminderActions.live = null
        ReminderActions.liveClosed()
        QuickAdds.release()
        off { QuickAdds.clear(c) }
    }

    private fun <T> off(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    private fun model(vararg today: String, next: Long? = null) = JSONObject().put("screen", "watch")
        .put("today", JSONArray(today.map { JSONObject().put("id", it).put("title", "Title $it").put("occ", "2030-01-10") }))
        .put("nextDayAt", next ?: JSONObject.NULL)

    private fun publish(vararg today: String, next: Long? = null) = off { WatchLink.publish(c, WatchModel.parse(model(*today, next = next).toString())!!) }

    private fun found() {
        here = true
        assertTrue(off { WatchLink.look(c) })
    }

    private fun send(path: String, vararg fields: Pair<String, Any>) = send(path, JSONObject(fields.toMap()).toString())

    private fun send(path: String, body: String) = off { WatchLink.handle(c, path, body.toByteArray()) }

    private fun kept() = off { QuickAdds.waiting(c) }

    private fun ticked() = off { PendingActions.all(c) }.map { it.event }

    private fun jobs(name: String) = WorkManager.getInstance(c).getWorkInfosForUniqueWork(name).get()

    // @feature:capture.watch
    @Test
    fun withoutAWatchNothingIsPut() {
        assertFalse(off { WatchLink.look(c) })
        publish("a")
        assertTrue(puts.isEmpty())
        found()
        // Seen once: it may be away at the next start.
        here = false
        assertTrue(off { WatchLink.look(c) })
        publish("a")
        assertEquals(1, puts.size)
    }

    // @feature:capture.watch
    @Test
    fun onlyAChangedViewIsPutAndNoTitleStaysOnDisk() {
        found()
        publish("a")
        publish("a")
        assertEquals(1, puts.size)
        publish("a", "b")
        assertEquals(2, puts.size)
        assertFalse(File(c.applicationInfo.dataDir).walk().filter { it.isFile }.any { it.readText().contains("Title a") })
    }

    // @feature:capture.watch
    @Test
    fun oneThatDidntArriveIsPutAgain() {
        found()
        publish("a")
        works = false
        publish("b")
        // Back as it was: still not what was put last.
        publish("a")
        works = true
        publish("a")
        assertEquals(4, puts.size)
    }

    // @feature:capture.watch
    @Test
    fun loggingOutTakesTheAccountOffTheWatch() {
        found()
        publish("a", next = System.currentTimeMillis() + 3_600_000)
        off {
            DeviceKeys(c).forget()
            AppViewModel.signedOutHere(c as Application, c.getSharedPreferences("watch-test", 0)) {}
        }
        assertFalse(puts.last().first.getBoolean("ready"))
        assertEquals(0, puts.last().first.getJSONArray("today").length())
        assertTrue(jobs(WatchWork.DAY).all { it.state == WorkInfo.State.CANCELLED })
        // A view worked out before the log-out comes too late.
        publish("a")
        assertFalse(puts.last().first.getBoolean("ready"))
    }

    // @feature:capture.watch
    @Test
    fun aHelloAsksForTheViewAgain() {
        assertTrue(send(WatchLink.HELLO, ""))
        assertEquals(1, asked)
        publish("a")
        assertTrue(puts.single().second > 0)
        // The same view, asked for again: the item changes, or the watch hears nothing.
        Thread.sleep(2)
        send(WatchLink.HELLO, "")
        publish("a")
        assertTrue(puts[1].second > puts[0].second)
    }

    // @feature:capture.watch
    @Test
    fun aHelloWithTheAppClosedStartsAJob() {
        ReminderActions.live = null
        send(WatchLink.HELLO, "")
        assertEquals(1, jobs(WatchWork.NOW).size)
    }

    // @feature:capture.watch
    @Test
    fun theNextDaysViewIsAJobSetOnce() {
        found()
        val next = System.currentTimeMillis() + 3_600_000
        publish("a", next = next)
        val job = jobs(WatchWork.DAY).single()
        publish("b", next = next)
        assertEquals(job.id, jobs(WatchWork.DAY).single().id)
        publish("b", next = next + 86_400_000)
        assertFalse(job.id == jobs(WatchWork.DAY).single().id)
    }

    // @feature:capture.watch
    @Test
    fun aTaskIsKeptOnceWithItsListAndPagesDate() {
        val qid = UUID.randomUUID().toString()
        repeat(2) { assertTrue(send(WatchLink.ADD, "qid" to qid, "title" to " Milk ", "list" to "g", "start" to "2030-01-11")) }
        val e = kept().single()
        assertEquals(qid, e.id)
        assertEquals(listOf("quick", "Milk", "g", "2030-01-11"), listOf("event", "title", "list", "orStart").map(e.event::getString))
        send(WatchLink.ADD, "qid" to "w2", "title" to "Odd", "start" to "soon")
        val odd = kept().map { it.event }.single { it.getString("title") == "Odd" }
        assertFalse(odd.has("orStart") || odd.has("list"))
        UUID.fromString(odd.getString("id"))
    }

    // The watch sends each once: what the phone can't write yet, it keeps itself.
    // @feature:capture.watch
    @Test
    fun aTaskAddedDuringStartSyncingWaitsForTheAccount() {
        off { DeviceKeys(c).save(Session("", "", "here", "", local = true)) }
        off { QuickAdds.handOver(c, 0) }
        assertTrue(send(WatchLink.ADD, "qid" to "w1", "title" to "Milk", "start" to "2030-01-11"))
        assertTrue(kept().isEmpty())
        assertEquals(1, jobs(WatchWork.NOW).size)
        assertFalse(off { WatchLink.again(c) })
        assertFalse(File(c.applicationInfo.dataDir).walk().filter { it.isFile }.any { it.readText().contains("Milk") })
        // The profile leaves its store; one more comes before its account is here.
        off {
            DeviceKeys(c).forget()
            AppViewModel.signedOutHere(c as Application, c.getSharedPreferences("watch-test", 0)) {}
        }
        assertTrue(send(WatchLink.ADD, "qid" to "w2", "title" to "Eggs"))
        off { DeviceKeys(c).save(Session("https://example.com", "anna@example.com", "anna", "token")) }
        QuickAdds.release()
        assertTrue(off { WatchLink.again(c) })
        assertEquals(listOf("Milk", "Eggs"), kept().map { it.event.getString("title") })
        assertEquals("2030-01-11", kept().first().event.getString("orStart"))
        // Once.
        assertTrue(off { WatchLink.again(c) })
        assertEquals(2, kept().size)
    }

    // The app was closed in between, or the session ended: nobody is signed in and nothing moves.
    // @feature:capture.watch
    @Test
    fun whatWaitsOutlivesAJobWithNobodySignedIn() {
        off { QuickAdds.handOver(c, 0) }
        assertTrue(send(WatchLink.ADD, "qid" to "w1", "title" to "Milk"))
        QuickAdds.release()
        off {
            DeviceKeys(c).forget()
            WatchLink.signedOut(c, ended = true)
        }
        ReminderActions.live = null
        val before = jobs(WatchWork.NOW).map { it.id to it.state }
        assertTrue(off { ReminderActions.watch(c) })
        assertEquals(before, jobs(WatchWork.NOW).map { it.id to it.state })
        assertFalse(puts.last().first.getBoolean("ready"))
        ReminderActions.live = app
        off { DeviceKeys(c).save(Session("https://example.com", "anna@example.com", "anna", "token")) }
        publish("a")
        assertEquals("Milk", kept().single().event.getString("title"))
    }

    // @feature:capture.watch
    @Test
    fun anEmptyViewThatDidntArriveIsPutAtTheNextStart() {
        found()
        publish("a")
        works = false
        off {
            DeviceKeys(c).forget()
            WatchLink.signedOut(c)
        }
        works = true
        repeat(2) { off { WatchLink.look(c) } }
        assertEquals(3, puts.size)
        assertFalse(puts.last().first.getBoolean("ready"))
    }

    // @feature:capture.watch
    @Test
    fun whatWaitsNeverGoesToAnotherAccount() {
        off { QuickAdds.handOver(c, 0) }
        assertTrue(send(WatchLink.ADD, "qid" to "w1", "title" to "Milk"))
        QuickAdds.release()
        off { DeviceKeys(c).save(Session("https://example.com", "ben@example.com", "ben", "token")) }
        assertFalse(off { WatchLink.again(c) })
        assertTrue(kept().isEmpty())
        // Logging out takes it away.
        off { WatchLink.signedOut(c) }
        off { DeviceKeys(c).save(Session("https://example.com", "anna@example.com", "anna", "token")) }
        assertTrue(off { WatchLink.again(c) })
        assertTrue(kept().isEmpty())
    }

    // @feature:capture.watch
    @Test
    fun aTaskThatCantBeKeptAtAllIsTriedAgain() {
        val key = Vault.testKey
        Vault.testKey = null
        var waits = 0
        WatchLink.pause = { if (++waits == 3) Vault.testKey = key }
        assertTrue(send(WatchLink.ADD, "qid" to "w1", "title" to "Milk"))
        assertEquals(3, waits)
        assertEquals(1, kept().size)
    }

    // The app came as an update over the one that served the watch, which was away at its start.
    // @feature:capture.watch
    @Test
    fun aWatchFirstHeardFromByATaskGetsItsView() {
        assertTrue(send(WatchLink.ADD, "qid" to "w1", "title" to "Milk"))
        assertTrue(off { WatchLink.inUse(c) })
        assertEquals(1, asked)
        send(WatchLink.ADD, "qid" to "w2", "title" to "Eggs")
        assertEquals(1, asked)
    }

    // @feature:capture.watch
    @Test
    fun loggingOutEmptiesAlsoAWatchNeverSeen() {
        off {
            DeviceKeys(c).forget()
            WatchLink.signedOut(c, ended = true)
        }
        assertFalse(puts.single().first.getBoolean("ready"))
    }

    // @feature:capture.watch
    @Test
    fun aTickIsADoneOfItsOccurrenceAndLeavesTheView() {
        repeat(2) { assertTrue(send(WatchLink.DONE, "qid" to "w1", "id" to "a", "occ" to "2030-01-10")) }
        val e = ticked().single()
        assertEquals(listOf("reminder", "done", "a", "2030-01-10"), listOf("feature", "event", "id", "occ").map(e::getString))
        found()
        publish("a", "b")
        val left = puts.single().first.getJSONArray("today")
        assertEquals("b", left.getJSONObject(0).getString("id"))
        assertEquals(1, left.length())
    }

    // @feature:capture.watch
    @Test
    fun whatIsntOursOrCantBeReadIsRefused() {
        assertFalse(send("/other", "qid" to "x"))
        assertFalse(send(WatchLink.ADD, "{oops"))
        assertFalse(send(WatchLink.ADD, "title" to "no qid"))
        // An empty title is taken but adds nothing.
        assertTrue(send(WatchLink.ADD, "qid" to "w3", "title" to "  "))
        assertTrue(kept().isEmpty())
    }

    /** This app was just installed over the Capacitor app: nobody is signed in until its data is here. */
    private fun updated() {
        off { DeviceKeys(c).forget() }
        MoveGate.dir(c).deleteRecursively()
        File(c.dataDir, "app_webview").mkdirs()
        MoveGate.successor = { true }
        MoveGate.forget()
        off { MoveGate.begin(c) }
        assertFalse(MoveGate.settled(c))
    }

    private fun signIn(user: String) = off { DeviceKeys(c).save(Session("https://example.com", "$user@example.com", user, "token")) }

    // @feature:capture.watch
    @Test
    fun whatTheWatchSendsBeforeTheMoveIsDoneAfterIt() {
        ReminderActions.live = null
        updated()
        val before = System.currentTimeMillis()
        repeat(2) { assertTrue(send(WatchLink.ADD, "qid" to "w1", "title" to "Milk")) }
        assertTrue(send(WatchLink.DONE, "qid" to "w2", "id" to "a", "occ" to "2030-01-10"))
        assertEquals(1, jobs(WatchWork.NOW).size)
        val after = System.currentTimeMillis()
        // Nothing says "signed out" on the watch meanwhile, and no title is readable on the disk.
        off { WatchLink.look(c) }
        assertTrue(off { ReminderActions.watch(c) })
        assertTrue(puts.isEmpty())
        assertFalse(off { WatchLink.resume(c) })
        assertFalse(File(c.applicationInfo.dataDir).walk().filter { it.isFile }.any { it.readText().contains("Milk") })
        ReminderActions.live = app
        signIn("anna")
        off { MoveGate.settle(c, owner = "anna") }
        assertTrue(off { WatchLink.resume(c) })
        assertEquals("Milk", kept().single().event.getString("title"))
        val tick = ticked().single()
        assertEquals("a", tick.getString("id"))
        assertTrue(tick.getLong("now") in before..after)
        // Once.
        assertTrue(off { WatchLink.resume(c) })
        assertEquals(listOf(1, 1), listOf(kept().size, ticked().size))
    }

    // @feature:capture.watch
    @Test
    fun whatCameBeforeTheMoveWaitsForItsAccount() {
        updated()
        assertTrue(send(WatchLink.ADD, "qid" to "w1", "title" to "Milk"))
        off { MoveGate.waitFor(c, "anna", "https://example.com") }
        assertTrue(MoveGate.settled(c))
        assertFalse(off { WatchLink.resume(c) })
        // Another one signs in meanwhile, and out again.
        signIn("ben")
        assertFalse(off { WatchLink.resume(c) })
        off {
            DeviceKeys(c).forget()
            WatchLink.signedOut(c)
        }
        assertTrue(kept().isEmpty())
        signIn("anna")
        off { MoveGate.settle(c, owner = "anna") }
        assertTrue(off { WatchLink.resume(c) })
        assertEquals("Milk", kept().single().event.getString("title"))
    }

    // @feature:capture.watch
    @Test
    fun whatCameBeforeTheMoveNeverGoesToAnotherAccount() {
        updated()
        assertTrue(send(WatchLink.ADD, "qid" to "w1", "title" to "Milk"))
        off { MoveGate.settle(c, owner = "anna") }
        assertFalse(off { WatchLink.resume(c) })
        signIn("ben")
        assertTrue(off { WatchLink.resume(c) })
        signIn("anna")
        assertTrue(off { WatchLink.resume(c) })
        assertTrue(kept().isEmpty())
    }

    // @feature:capture.watch
    @Test
    fun theWatchesIdsAreRememberedBoundedly() {
        repeat(250) { send(WatchLink.ADD, "qid" to "q$it", "title" to " ") }
        val seen = c.getSharedPreferences("ensydo-watch", 0).getString("seen", "[]")
        assertEquals(200, JSONArray(seen).length())
        assertEquals("q249", JSONArray(seen).getString(199))
    }
}
