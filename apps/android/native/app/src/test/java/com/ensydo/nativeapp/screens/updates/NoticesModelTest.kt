package com.ensydo.nativeapp.screens.updates

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.reminders.AlarmReceiver
import com.ensydo.nativeapp.reminders.NoticeGroup
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.reminders.TapSeen
import com.ensydo.nativeapp.ui.account.DeviceName
import java.util.concurrent.CopyOnWriteArrayList
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows

/**
 * The core's notices screen (screens/notices.rs) as the app reads it, how it's worded (the web's
 * activity.ts and own-edits.ts), and what [ActivityWatch] does with it in view and out of it.
 */
@RunWith(RobolectricTestRunner::class)
class NoticesModelTest {
    private val ana = """{"id":"ana","name":"Ana","you":false,"avatar":{"picture":null,"color":"teal","letters":"A"}}"""

    private val trip = """{"id":"l1","name":"Trip","mark":{"icon":{"kind":"lucide","name":"plane"},"color":"teal","inbox":false},"trashed":false}"""

    private fun notice(key: String, kind: String, subject: String, line: String? = null, live: Boolean = true) = """
        {"key":"$key","kind":"$kind","cancelled":false,"listId":"l1","list":$trip,"taskId":"t-$key","by":$ana,"subject":"$subject",
         ${line?.let { "\"line\":\"$it\"," } ?: ""}"at":1766400000000,"live":$live,"told":{"space":"l1","seq":7},
         "link":"https://app.example/t/abc"}
    """.trimIndent()

    private val own = """
        {"round":2,"device":{"kind":"browser","browser":"Chrome","os":"Windows"},"icon":"computer","count":2,
         "lines":[{"taskId":"t1","subject":"Buy stamps","changes":[{"said":"completed","count":1,"dateOnly":false}]},
                  {"taskId":"t2","subject":"Call Bo","changes":[{"said":"setPriority","count":1,"detail":{"detail":"priorities","old":0,"new":3},"dateOnly":false}]}],
         "listId":"l1","taskId":"t1","others":["t2"]}
    """.trimIndent()

    private val res = ApplicationProvider.getApplicationContext<Context>().resources

    // @feature:updates.shared-notices
    @Test
    fun readsOthersNews() {
        val m = NoticesModel.parse(JSONObject("""{"events":[${notice("c1", "comment", "Plan the trip", line = "See you there")}]}"""))!!
        val n = m.events.single()
        assertEquals("comment", n.kind)
        assertEquals("Ana", n.by?.name)
        assertEquals("See you there", n.line)
        assertEquals(Told("l1", 7), n.told)
        assertEquals("https://app.example/t/abc", n.link)
        assertEquals("Trip", n.list?.name)
        assertEquals("teal", n.list?.mark?.color)
        assertTrue(n.live)
        assertNull(m.summary)
        assertNull(m.own)
        assertEquals("Ana commented", NoticeWords.title(res, n))
        assertEquals("“Plan the trip”: See you there", NoticeWords.body(res, n))
    }

    // @feature:updates.shared-notices
    @Test
    fun theLoadingModelIsNone() {
        assertNull(NoticesModel.parse(JSONObject("""{"screen":"notices"}""")))
    }

    // @feature:updates.shared-notices
    @Test
    fun severalAtOnceAreSummedUp() {
        val m = NoticesModel.parse(
            JSONObject(
                """{"events":[${notice("a", "completed", "Shop")},${notice("b", "completed", "Cook")}],
                 "summary":{"same":true,"count":2,"by":$ana,"listId":"l1","list":$trip,"taskIds":["t-a","t-b"]}}""",
            ),
        )!!
        val s = m.summary!!
        assertEquals("Trip", s.list?.name)
        assertEquals("Ana completed 2 tasks", NoticeWords.summaryTitle(res, s, m.events))
        assertEquals("“Shop”, “Cook”", NoticeWords.summaryBody(res, s, m.events))
        assertEquals("One update while you were away", NoticeWords.awayTitle(res, 1))
        assertEquals("12 updates while you were away", NoticeWords.awayTitle(res, 12))
    }

    // @feature:updates.own-devices
    @Test
    fun readsTheOwnCard() {
        val card = NoticesModel.parse(JSONObject("""{"events":[],"own":$own}"""))!!.own!!
        assertEquals(DeviceName.Browser("Chrome", "Windows"), card.device)
        assertEquals("computer", card.icon)
        assertEquals(listOf("t2"), card.others)
        assertEquals(Said("completed"), card.lines[0].changes.single().said)
        assertEquals(Detail.Priorities(0, 3), card.lines[1].changes.single().detail)
        assertFalse(card.lines[1].changes.single().dateOnly)
        assertEquals("Chrome on Windows · 2 tasks", NoticeWords.ownTitle(res, card))
        assertEquals("Your phone", NoticeWords.device(res, DeviceName.App))
    }

    /** A core that hands out one model and keeps what it was sent. */
    private class Core(var model: String) : ScreenSource {
        val sent = CopyOnWriteArrayList<JSONObject>()
        override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
        override fun read(key: String): String? = model
        override fun send(event: () -> JSONObject) {
            sent += event()
        }
    }

    // @feature:updates.shared-notices @feature:updates.own-devices
    @Test
    fun inViewItsACardAndTheCoreIsToldOnce() {
        val core = Core("")
        val watch = ActivityWatch(ApplicationProvider.getApplicationContext(), core, { true }) { it.run() }
        val m = NoticesModel.parse(JSONObject("""{"events":[${notice("c1", "comment", "Plan")}],"own":$own}"""))!!
        watch.take(m, inView = true)
        assertEquals(listOf("c1"), watch.others.value?.events?.map { it.key })
        assertEquals(2, watch.own.value?.round)
        val told = core.sent.single()
        assertEquals("noticesTold", told.getString("event"))
        assertEquals("c1", told.getJSONArray("keys").getString(0))
        watch.ownGone()
        assertNull(watch.own.value)
        assertEquals("ownGone", core.sent.last().getString("event"))
        watch.close()
    }

    // @feature:updates.shared-notices @feature:updates.own-devices
    @Test
    fun outOfViewNoCardAndTheOwnEditsGo() {
        val core = Core("")
        val watch = ActivityWatch(ApplicationProvider.getApplicationContext(), core, { false }) { it.run() }
        val m = NoticesModel.parse(JSONObject("""{"events":[${notice("c1", "comment", "Plan")}],"own":$own}"""))!!
        // (Off the main thread, as the watch reads.)
        Thread { watch.take(m, inView = false) }.apply { start() }.join()
        val posted = Shadows.shadowOf(ApplicationProvider.getApplicationContext<Context>().getSystemService(NotificationManager::class.java)).allNotifications.filterNot(NoticeGroup::isSummary)
        assertEquals(listOf("Ana commented"), posted.map { it.extras.getString(Notification.EXTRA_TITLE) })
        assertNull(watch.others.value)
        assertNull(watch.own.value)
        assertEquals(listOf("noticesTold", "ownGone"), core.sent.map { it.getString("event") })
        watch.close()
    }

    /** The tap opens the task's link and sees the news, as a swipe does (3L8uZLdF). */
    // @feature:updates.shared-notices
    @Test
    fun aTappedNotificationMarksItsNewsSeen() {
        val c = ApplicationProvider.getApplicationContext<Context>()
        val watch = ActivityWatch(c, Core(""), { false }) { it.run() }
        val m = NoticesModel.parse(JSONObject("""{"events":[${notice("c1", "comment", "Plan")}]}"""))!!
        Thread { watch.take(m, inView = false) }.apply { start() }.join()
        val posted = Shadows.shadowOf(c.getSystemService(NotificationManager::class.java)).allNotifications.single { !NoticeGroup.isSummary(it) }
        val tap = Shadows.shadowOf(posted.contentIntent).savedIntent
        val swipe = Shadows.shadowOf(posted.deleteIntent).savedIntent
        val e = TapSeen.take(tap, 5L)!!
        assertEquals("updates seen", e.getString("feature") + " " + e.getString("event"))
        assertEquals(JSONArray(swipe.getStringExtra("told")).toString(), e.getJSONArray("told").toString())
        assertEquals(1, e.getJSONArray("told").length())
        assertNull(TapSeen.take(tap, 5L))
        watch.close()
    }

    // @feature:updates.shared-notices
    @Test
    fun aSwipedNotificationMarksItsNewsSeen() {
        val c = ApplicationProvider.getApplicationContext<Context>()
        val watch = ActivityWatch(c, Core(""), { false }) { it.run() }
        val m = NoticesModel.parse(JSONObject("""{"events":[${notice("c1", "comment", "Plan")}]}"""))!!
        Thread { watch.take(m, inView = false) }.apply { start() }.join()
        val posted = Shadows.shadowOf(c.getSystemService(NotificationManager::class.java)).allNotifications.single { !NoticeGroup.isSummary(it) }
        val swipe = Shadows.shadowOf(posted.deleteIntent).savedIntent
        assertEquals(AlarmReceiver.ACTIVITY_SEEN, swipe.action)
        // The swipe's broadcast sends the core its news' place, to the app's core when it's open.
        val sent = CopyOnWriteArrayList<JSONObject>()
        val before = ReminderActions.live
        ReminderActions.live = object : ReminderActions.Live {
            override fun reminder(event: JSONObject) = Unit
            override fun send(event: JSONObject) {
                sent += event
            }
        }
        try {
            Thread { AlarmReceiver.handle(c, swipe, swipe.action!!) }.apply { start() }.join()
        } finally {
            ReminderActions.live = before
        }
        val e = sent.single()
        assertEquals("updates" to "seen", e.getString("feature") to e.getString("event"))
        val told = e.getJSONArray("told").getJSONObject(0)
        assertEquals("l1" to 7L, told.getString("space") to told.getLong("seq"))
        watch.close()
    }

    // @feature:updates.shared-notices
    @Test
    fun newsSeenElsewhereTakesItsNotificationBack() {
        val c = ApplicationProvider.getApplicationContext<Context>()
        val watch = ActivityWatch(c, Core(""), { false }) { it.run() }
        val m = NoticesModel.parse(JSONObject("""{"events":[${notice("c1", "comment", "Plan")}]}"""))!!
        Thread { watch.take(m, inView = false) }.apply { start() }.join()
        val nm = Shadows.shadowOf(c.getSystemService(NotificationManager::class.java))
        assertEquals(1, nm.allNotifications.filterNot(NoticeGroup::isSummary).size)
        val seen = NoticesModel.parse(JSONObject("""{"events":[],"retract":["t-c1"]}"""))!!
        assertEquals(listOf("t-c1"), seen.retract)
        Thread { watch.take(seen, inView = false) }.apply { start() }.join()
        assertEquals(0, nm.allNotifications.size)
        watch.close()
    }
}
