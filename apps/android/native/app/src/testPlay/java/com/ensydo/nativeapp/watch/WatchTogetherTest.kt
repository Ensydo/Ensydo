package com.ensydo.nativeapp.watch

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.shared.Vault
import com.ensydo.wear.ListenerService
import com.ensydo.wear.Outbox
import com.ensydo.wear.Phone
import com.ensydo.wear.PhoneView
import com.ensydo.wear.Repo
import com.google.android.gms.wearable.PutDataMapRequest
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The phone's side and the watch app's own code (the sources in apps/android/android/wear, compiled in
 * here: build.gradle, WatchCode) talk to each other through Google's library and [Air]. No emulator
 * does that: pairing two needs the Play Store and a person. What stays for real devices (zG8Su6os):
 * Google's side, the two manifests' filters, and that both apps have one ID and key.
 */
@RunWith(RobolectricTestRunner::class)
@Config(shadows = [ShadowWearable::class, ShadowPlayServices::class, ShadowRows::class, ShadowItems::class, ShadowEvents::class])
class WatchTogetherTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private lateinit var air: Air

    /** What the phone's core shows for the watch now. */
    private var model = model()

    private val app = object : ReminderActions.Live {
        override fun reminder(event: JSONObject) = Unit
        override fun watch() = WatchLink.publish(c, WatchModel.parse(model.toString())!!)
    }

    @Before
    fun setUp() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        WorkManagerTestInitHelper.initializeTestWorkManager(c)
        for (p in listOf("ensydo-watch", Repo.PREFS)) c.getSharedPreferences(p, 0).edit().clear().commit()
        off {
            QuickAdds.clear(c)
            PendingActions.clear(c)
        }
        signIn("anna")
        QuickAdds.release()
        WatchLink.pause = {}
        ReminderActions.live = app
        air = Air(c, Robolectric.setupService(WearService::class.java), Robolectric.setupService(ListenerService::class.java))
        Air.now = air
        Repo.reset()
        Repo.load(c)
    }

    @After
    fun tearDown() {
        idle()
        MoveGate.successor = MoveGate::takesItsPlace
        MoveGate.dir(c).deleteRecursively()
        File(c.dataDir, "app_webview").deleteRecursively()
        MoveGate.forget()
        ReminderActions.live = null
        ReminderActions.liveClosed()
        QuickAdds.release()
        off { QuickAdds.clear(c) }
        assertEquals(emptyList<Throwable>(), air.crashes)
    }

    private fun <T> off(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    /**
     * Waits until the watch's own thread has nothing left to send or ask. More than once: what it
     * sends makes the phone answer, and the answer makes the watch look for more to send.
     */
    private fun idle() {
        val worker = Phone::class.java.getDeclaredField("worker").apply { isAccessible = true }.get(null) as ExecutorService
        repeat(5) { worker.submit {}.get(20, TimeUnit.SECONDS) }
    }

    private fun signIn(user: String) = off { DeviceKeys(c).save(Session("https://example.com", "$user@example.com", user, "token")) }

    private fun task(id: String, title: String = "Title $id", occ: String = "2030-01-10") =
        JSONObject().put("id", id).put("title", title).put("late", false).put("priority", 2).put("occ", occ)
            .put("due", JSONObject().put("date", "2030-01-10").put("time", "19:05").put("word", "today").put("days", 0))

    private fun model(today: List<JSONObject> = emptyList(), upcoming: List<JSONObject> = emptyList(), inbox: List<JSONObject> = emptyList()) =
        JSONObject().put("screen", "watch").put("today", JSONArray(today)).put("upcoming", JSONArray(upcoming)).put("inbox", JSONArray(inbox))
            .put("lists", JSONArray().put(JSONObject().put("id", "in").put("name", "Inbox").put("inbox", true))).put("timeFormat", "24")

    private fun publish(m: JSONObject) {
        model = m
        off { app.watch() }
    }

    /** The watch app opens: its MainActivity's onStart. */
    private fun open() {
        Phone.fetch(c)
        idle()
    }

    private fun watch() = Repo.load(c)
    private fun kept() = off { QuickAdds.waiting(c) }.map { it.event }
    private fun ticked() = off { PendingActions.all(c) }.map { it.event }
    private fun sent(path: String) = air.messages.filter { it.first == path }.map { String(it.second, Charsets.UTF_8) }

    /** The Capacitor app put its view, which stays when it's updated. */
    private fun oldAppsView(view: String) {
        air.data.putDataItem(PutDataMapRequest.create("/ensydo/snapshot").apply { dataMap.putString("view", view) }.asPutDataRequest())
    }

    // @feature:capture.watch
    @Test
    fun aNewWatchAsksAndShowsWhatThePhoneHas() {
        val lines = JSONArray().put(JSONObject().put("text", "Bread").put("done", true)).put(JSONObject().put("text", "Milk").put("done", false))
        val a = task("a", "Shop").put("notes", "Two bags").put("checklist", JSONObject().put("lines", lines).put("done", 1).put("total", 5))
        model = model(listOf(a), listOf(task("b")), listOf(task("i", occ = "")))
        assertTrue(watch().empty)
        open()
        assertFalse(watch().empty)
        assertEquals(listOf(WatchLink.HELLO), air.messages.map { it.first })
        val w = watch()
        assertTrue(w.view.ready)
        val shop = PhoneView.Task(
            "a", "Shop", "19:05", late = false, priority = 2, occ = "2030-01-10", date = "", notes = "Two bags",
            checklist = listOf(PhoneView.Line("Bread", true), PhoneView.Line("Milk", false)), checklistDone = 1, checklistTotal = 5,
        )
        assertEquals(listOf(shop), w.today)
        assertEquals("b" to "2030-01-10", w.upcoming.single().let { it.id to it.date })
        assertEquals("i" to "", w.inbox!!.single().let { it.id to it.occ })
        assertEquals(listOf(PhoneView.TaskList("in", "Inbox", true)), w.view.lists)
    }

    // @feature:capture.watch
    @Test
    fun aTaskAndATickReachThePhoneOnceAndAsTheyWere() {
        publish(model(listOf(task("a"), task("n", occ = ""))))
        open()
        assertTrue(watch().today.size == 2)
        val title = "Käse \"laut\" \\ 牛乳 🥛\n~Shopping"
        // The phone took them, but the watch didn't hear so: it sends them again.
        air.losesAnswerTo += listOf(WatchLink.ADD, WatchLink.DONE)
        Repo.add(c, title, null, "2030-01-10")
        idle()
        assertEquals(1, sent(WatchLink.ADD).size)
        for (t in watch().today) Repo.tick(c, t)
        Repo.settle(c, all = true)
        idle()
        assertEquals(2, watch().waiting)
        Phone.flush(c)
        idle()
        assertEquals(0, watch().waiting)

        assertEquals(2, sent(WatchLink.ADD).size)
        assertEquals(1, sent(WatchLink.ADD).toSet().size)
        assertEquals(3, sent(WatchLink.DONE).size)
        assertEquals(2, sent(WatchLink.DONE).toSet().size)
        val add = kept().single()
        assertEquals(title, add.getString("title"))
        assertEquals("2030-01-10", add.getString("orStart"))
        // As the watch's id for it: however often it comes, it's one task.
        assertEquals(JSONObject(sent(WatchLink.ADD).first()).getString("qid"), add.getString("id"))
        assertEquals(listOf("a" to "2030-01-10", "n" to ""), ticked().map { it.getString("id") to it.getString("occ") })

        // Gone from the watch, before and after the phone's next view.
        assertTrue(watch().today.isEmpty())
        off { app.watch() }
        assertTrue(watch().view.today.isEmpty())
    }

    /** The bytes themselves: a watch app in use can't be changed along with the phone's. */
    // @feature:capture.watch
    @Test
    fun theBytesAreTheOnesTheReleasedAppsUse() {
        val lines = JSONArray().put(JSONObject().put("text", "Bread").put("done", true))
        val a = task("a", "Ä").put("notes", "Two").put("checklist", JSONObject().put("lines", lines).put("done", 1).put("total", 5))
        publish(model(listOf(a), listOf(task("b", "B"))))
        off { WatchLink.handle(c, WatchLink.HELLO, ByteArray(0)) }
        val row = { id: String, title: String -> """{"id":"$id","title":"$title","due":"19:05","late":false,"priority":2,"occ":"2030-01-10"""" }
        val more = """"notes":"Two","checklist":[{"text":"Bread","done":true}],"checklistCount":{"done":1,"total":5}"""
        val view = """{"v":1,"ready":true,"today":[${row("a", "Ä")},$more}],"upcoming":[${row("b", "B")},"date":"2030-01-10"}],"inbox":[],"lists":[{"id":"in","name":"Inbox","inbox":true}]}"""
        assertEquals(view, c.getSharedPreferences(Repo.PREFS, 0).getString("view", null))
        val asked = c.getSharedPreferences("ensydo-watch", 0).getLong("asked", 0)
        val item = PutDataMapRequest.create("/ensydo/snapshot").apply {
            dataMap.putString("view", view)
            dataMap.putLong("asked", asked)
        }.asPutDataRequest()
        assertEquals(listOf("/ensydo/snapshot"), air.items.keys.toList())
        assertArrayEquals(item.data, air.items.getValue("/ensydo/snapshot"))

        Repo.add(c, "Ö", null, "2030-01-11")
        Repo.tick(c, watch().today.single())
        Repo.settle(c, all = true)
        idle()
        assertEquals(0, watch().waiting)
        val (add, done) = air.messages
        val qid = { m: Pair<String, ByteArray> -> JSONObject(String(m.second)).getString("qid") }
        assertEquals("/ensydo/add", add.first)
        assertArrayEquals("""{"qid":"${qid(add)}","title":"Ö","start":"2030-01-11"}""".toByteArray(), add.second)
        assertEquals("/ensydo/done", done.first)
        assertArrayEquals("""{"qid":"${qid(done)}","id":"a","occ":"2030-01-10"}""".toByteArray(), done.second)
    }

    // @feature:capture.watch
    @Test
    fun anEmptyPhoneAndALoggedOutOneLookDifferent() {
        publish(model())
        off { WatchLink.handle(c, WatchLink.HELLO, ByteArray(0)) }
        watch().let {
            assertTrue(it.view.ready)
            assertFalse(it.empty)
            assertEquals(listOf(0, 0, 0), listOf(it.today.size, it.upcoming.size, it.inbox!!.size))
        }
        publish(model(listOf(task("a"))))
        assertEquals("a", watch().today.single().id)
        // Logged out: nothing of the account stays on the watch.
        off {
            DeviceKeys(c).forget()
            WatchLink.signedOut(c)
        }
        assertFalse(watch().view.ready)
        assertFalse(c.getSharedPreferences(Repo.PREFS, 0).getString("view", "")!!.contains("Title"))
        assertTrue(watch().view.lists.isEmpty())
    }

    // @feature:capture.watch
    @Test
    fun aViewTooLargeForTheWayThereComesShortenedFromItsEnd() {
        fun many(page: String, n: Int) = List(n) { task("$page$it", "牛".repeat(200)).put("notes", "乳".repeat(200)) }
        publish(model(many("t", 60), many("u", 100), many("i", 60)))
        off { WatchLink.handle(c, WatchLink.HELLO, ByteArray(0)) }
        val w = watch()
        assertFalse(w.empty)
        assertEquals(List(60) { "t$it" }, w.today.map { it.id })
        assertEquals(List(w.upcoming.size) { "u$it" }, w.upcoming.map { it.id })
        assertTrue("${w.upcoming.size}", w.upcoming.size in 1..99)
        assertTrue(w.inbox!!.isEmpty())
        assertTrue(w.today.all { it.title == "牛".repeat(200) && it.notes == "乳".repeat(200) })
    }

    // @feature:capture.watch
    @Test
    fun whatHappensOutOfReachGoesOverLater() {
        publish(model(listOf(task("a"), task("b"))))
        open()
        assertTrue(watch().today.size == 2)
        air.away()
        // As many as the watch keeps, with the tick.
        repeat(199) { Repo.add(c, "Task $it", null) }
        Repo.tick(c, watch().today.first())
        Repo.settle(c, all = true)
        publish(model(listOf(task("a"), task("b"), task("c"))))
        assertEquals(200, watch().waiting)
        assertEquals(listOf("b"), watch().today.map { it.id })
        // Opened there, it has the view it had.
        open()
        assertEquals(listOf("b"), watch().today.map { it.id })
        assertTrue(kept().isEmpty())
        air.back()
        idle()
        assertEquals(0, watch().waiting)
        assertEquals(List(199) { "Task $it" }, kept().map { it.getString("title") })
        assertEquals("a", ticked().single().getString("id"))
        assertEquals(listOf("b", "c"), watch().today.map { it.id })
    }

    /** Updated from the Capacitor app and not opened yet, or still moving its tasks. */
    // @feature:capture.watch
    @Test
    fun beforeTheMoveTheWatchKeepsTheOldAppsViewAndNothingIsLost() {
        oldAppsView("""{"v":1,"ready":true,"today":[{"id":"a","title":"Title a","due":"","late":false,"priority":0,"occ":"2030-01-10"}],"upcoming":[],"inbox":[],"lists":[]}""")
        ReminderActions.live = null
        off { DeviceKeys(c).forget() }
        MoveGate.dir(c).deleteRecursively()
        File(c.dataDir, "app_webview").mkdirs()
        MoveGate.successor = { true }
        MoveGate.forget()
        off { MoveGate.begin(c) }
        assertFalse(MoveGate.settled(c))

        // The watch app opens for the first time since: the item is still there.
        c.getSharedPreferences(Repo.PREFS, 0).edit().clear().commit()
        assertTrue(watch().empty)
        open()
        assertEquals("a", watch().today.single().id)
        Repo.add(c, "Milk", null, "2030-01-10")
        Repo.tick(c, watch().today.single())
        Repo.settle(c, all = true)
        idle()
        assertEquals(0, watch().waiting)
        off {
            WatchLink.look(c)
            ReminderActions.watch(c)
        }
        // Not "Open Ensydo on your phone", and nothing written for nobody.
        assertTrue(watch().view.ready)
        assertTrue(c.getSharedPreferences("ensydo-quick-adds", 0).all.isEmpty())
        assertTrue(ticked().isEmpty())
        assertEquals(2, JSONArray(c.getSharedPreferences("ensydo-watch", 0).getString("held", null)).length())

        signIn("anna")
        ReminderActions.live = app
        off {
            MoveGate.settle(c, owner = "anna")
            assertTrue(WatchLink.look(c))
        }
        assertEquals("Milk" to "2030-01-10", kept().single().let { it.getString("title") to it.getString("orStart") })
        assertEquals("a", ticked().single().getString("id"))
        publish(model(listOf(task("a"), task("new"))))
        assertEquals(listOf("new"), watch().today.map { it.id })
    }

    /** A phone app newer than the watch's: what the watch doesn't know, it leaves out. */
    // @feature:capture.watch
    @Test
    fun anOlderWatchReadsANewerPhone() {
        publish(model(listOf(task("a"))))
        off { WatchLink.handle(c, WatchLink.HELLO, ByteArray(0)) }
        val newer = JSONObject(c.getSharedPreferences(Repo.PREFS, 0).getString("view", null)!!).put("v", 2).put("later", JSONArray().put(1))
        newer.getJSONArray("today").getJSONObject(0).put("tags", JSONArray().put("x")).put("due", "9:00")
        Wear.put(c, newer.toString(), 0) {}
        assertEquals("a" to "9:00", watch().today.single().let { it.id to it.due })
    }

    /** What a watch app sent before it dated tasks and ticks, and one that asks for more than this phone knows. */
    // @feature:capture.watch
    @Test
    fun thePhoneTakesWhatOtherWatchAppsSend() {
        air.message.sendMessage("phone", Outbox.PATH_ADD, """{"qid":"6f1c1c0e-3f0a-4c57-9d7e-0d6f7b8a9c01","title":"Milk"}""".toByteArray())
        air.message.sendMessage("phone", Outbox.PATH_DONE, """{"qid":"q2","id":"a"}""".toByteArray())
        air.message.sendMessage("phone", Outbox.PATH_ADD, """{"qid":"6f1c1c0e-3f0a-4c57-9d7e-0d6f7b8a9c02","title":"Tea","color":"red"}""".toByteArray())
        air.message.sendMessage("phone", "/ensydo/unknown", "{}".toByteArray())
        assertEquals(listOf("Milk", "Tea"), kept().map { it.getString("title") })
        assertEquals("a" to "", ticked().single().let { it.getString("id") to it.getString("occ") })
        assertFalse(kept().first().has("orStart"))
    }

    // @feature:capture.watch
    @Test
    fun withoutTheAppOnThePhoneTheWatchWaits() {
        publish(model(listOf(task("a"))))
        air.withoutTheApp = true
        open()
        Repo.add(c, "Milk", null)
        idle()
        assertTrue(watch().empty)
        assertEquals(1, watch().waiting)
        assertTrue(air.messages.isEmpty())
        // Installed.
        air.withoutTheApp = false
        air.back()
        open()
        assertEquals(0, watch().waiting)
        assertEquals("Milk", kept().single().getString("title"))
        assertEquals("a", watch().today.single().id)
    }
}
