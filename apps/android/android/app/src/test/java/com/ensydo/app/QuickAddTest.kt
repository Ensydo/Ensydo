package com.ensydo.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.Intent
import android.os.Bundle
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowLooper

@RunWith(RobolectricTestRunner::class)
class QuickAddTest : AppTest() {

    private val nm get() = c.getSystemService(NotificationManager::class.java)

    @Test
    fun addQueuesATask() {
        QuickAdd.add(c, "Dentist friday 3pm", "", "")
        val e = queued().single()
        assertEquals("add", e.getString("type"))
        assertEquals("Dentist friday 3pm", e.getString("title"))
        assertFalse(e.has("body"))
        assertFalse(e.has("link"))
        assertTrue(e.has("qid"))
    }

    @Test
    fun addKeepsBodyAndLink() {
        QuickAdd.add(c, "Article", "read later", "https://example.com")
        val e = queued().single()
        assertEquals("read later", e.getString("body"))
        assertEquals("https://example.com", e.getString("link"))
    }

    @Test
    fun notificationIsOnByDefault() {
        snapshot("lists" to JSONArray())
        assertTrue(QuickAdd.notificationOn(c))
        QuickAdd.refreshNotification(c)
        assertEquals(1, shadowOf(nm).allNotifications.size)
    }

    @Test
    fun aBackupLeavesTheQuickAddNotificationAlone() {
        // Audit 08-02: the backup's progress notice had quick add's ID and took it away.
        snapshot("lists" to JSONArray())
        QuickAdd.refreshNotification(c)
        BackupNotice.update(c, 1, 10)
        assertEquals("Ensydo · Today", shadowOf(main()!!).contentTitle.toString())
        BackupNotice.finish(c, 1, false)
        assertNotNull("quick add gone after a backup", main())
        assertEquals("Ensydo · Today", shadowOf(main()!!).contentTitle.toString())
    }

    @Test
    fun notificationShowsTodaysCountWhenOn() {
        snapshot("lists" to JSONArray(), "today" to JSONArray().put(JSONObject().put("id", "a")).put(JSONObject().put("id", "b")))
        QuickAdd.setNotification(c, true)
        val n = shadowOf(nm).allNotifications.single()
        assertEquals("Ensydo · Today", shadowOf(n).contentTitle.toString())
        assertEquals("2 tasks today", shadowOf(n).contentText.toString())
        assertTrue(n.flags and android.app.Notification.FLAG_ONGOING_EVENT != 0)
        assertEquals(listOf("New task", "Quick add", "Speak"), n.actions.map { it.title.toString() })
        assertNotNull(n.actions[0].remoteInputs?.singleOrNull())

        QuickAdd.setNotification(c, false)
        assertEquals(0, shadowOf(nm).allNotifications.size)
    }

    @Test
    fun theLockScreenShowsNoCountOrReplyField() {
        snapshot("lists" to JSONArray(), "today" to JSONArray().put(JSONObject().put("id", "a")))
        QuickAdd.setNotification(c, true)
        val n = shadowOf(nm).allNotifications.single()
        assertEquals(android.app.Notification.VISIBILITY_PRIVATE, n.visibility)
        val p = n.publicVersion
        assertEquals("Ensydo · Today", p.extras.getString(android.app.Notification.EXTRA_TITLE))
        assertEquals(null, p.extras.getCharSequence(android.app.Notification.EXTRA_TEXT))
        assertEquals(0, p.actions?.size ?: 0)
    }

    @Test
    fun tapOpensTodayAndSpeakIsHandsFree() {
        snapshot("lists" to JSONArray())
        QuickAdd.refreshNotification(c)
        val n = shadowOf(nm).allNotifications.single()
        val tap = shadowOf(n.contentIntent).savedIntent
        assertEquals(MainActivity::class.java.name, tap.component?.className)
        assertEquals("today", tap.getStringExtra(MainActivity.EXTRA_VIEW))
        val quick = shadowOf(n.actions[1].actionIntent).savedIntent
        assertEquals(QuickAddActivity::class.java.name, quick.component?.className)
        assertFalse(quick.getBooleanExtra(QuickAddActivity.EXTRA_HANDS_FREE, false))
        val speak = shadowOf(n.actions[2].actionIntent).savedIntent
        assertEquals(QuickAddActivity.ACTION_SPEAK, speak.action)
        assertTrue(speak.getBooleanExtra(QuickAddActivity.EXTRA_HANDS_FREE, false))
        // Through the alias other apps can't start: the only way hands-free goes on.
        assertEquals(QuickAddActivity.HANDS_FREE, speak.component?.className)
    }

    @Test
    fun swipedAwayItComesBack() {
        snapshot("lists" to JSONArray())
        QuickAdd.setNotification(c, true)
        val n = shadowOf(nm).allNotifications.single()
        assertNotNull(n.deleteIntent)
        nm.cancelAll()
        QuickAdd().onReceive(c, Intent(c, QuickAdd::class.java).setAction(QuickAdd.DISMISSED))
        assertEquals(1, shadowOf(nm).allNotifications.size)
        // Not once it's off.
        QuickAdd.setNotification(c, false)
        QuickAdd().onReceive(c, Intent(c, QuickAdd::class.java).setAction(QuickAdd.DISMISSED))
        assertEquals(0, shadowOf(nm).allNotifications.size)
    }

    @Test
    fun theThirdSwipeAsksInItsPlace() {
        snapshot("lists" to JSONArray())
        QuickAdd.setNotification(c, true)
        swipe()
        swipe()
        assertNotNull(main())
        assertNull(question())

        swipe()
        assertNull(main())
        val q = question()!!
        assertEquals("Keep the “Ensydo · Today” notification?", shadowOf(q).contentTitle.toString())
        assertTrue(shadowOf(q).contentText.toString().contains("Settings → Notifications"))
        assertEquals(listOf("Show again", "Hide 30 min", "Turn off"), q.actions.map { it.title.toString() })
        assertEquals(0, q.flags and Notification.FLAG_ONGOING_EVENT)
        assertEquals(QuickAdd.QUESTION_DISMISSED, shadowOf(q.deleteIntent).savedIntent.action)
        // A tap opens Settings → Notifications in the app.
        val tap = shadowOf(q.contentIntent).savedIntent
        assertEquals(MainActivity::class.java.name, tap.component?.className)
        assertEquals("notifications", tap.getStringExtra(MainActivity.EXTRA_SETTINGS))

        // Changes to the tasks (or other notifications) don't bring it back while it asks.
        Store.refresh(c)
        QuickAdd.bump(c)
        assertNull(main())
    }

    @Test
    fun showAgainIsForGood() {
        snapshot("lists" to JSONArray())
        QuickAdd.setNotification(c, true)
        repeat(3) { swipe() }
        tapAction(question()!!, "Show again")
        assertNotNull(main())
        assertNull(question())
        assertTrue(QuickAdd.notificationOn(c))
        // Never asks again: every swipe just brings it back.
        repeat(6) {
            swipe()
            assertNotNull(main())
            assertNull(question())
        }
        // Stored, so an app restart or a reboot keeps it (a fresh receiver reads the prefs).
        assertTrue(Store.prefs(c).getBoolean("quickAddKept", false))
        // Switching it off and on in Settings starts afresh (the question says it's changed there).
        QuickAdd.setNotification(c, false)
        QuickAdd.setNotification(c, true)
        asksAtTheThirdSwipe()
    }

    /** Back at once twice, then the question in its place. */
    private fun asksAtTheThirdSwipe() {
        repeat(2) {
            swipe()
            assertNotNull(main())
            assertNull(question())
        }
        swipe()
        assertNull(main())
        assertNotNull(question())
    }

    @Test
    fun turnOffStaysOff() {
        snapshot("lists" to JSONArray())
        QuickAdd.setNotification(c, true)
        repeat(3) { swipe() }
        tapAction(question()!!, "Turn off")
        nm.cancel(QuickAdd.QUESTION_ID)
        Store.refresh(c)
        QuickAdd.bump(c)
        receive(QuickAdd.WAKE)
        assertFalse(QuickAdd.notificationOn(c))
        assertNull(main())
        assertNull(question())
    }

    @Test
    fun hideFor30MinutesThenItComesBack() {
        snapshot("lists" to JSONArray())
        QuickAdd.setNotification(c, true)
        repeat(3) { swipe() }
        val before = System.currentTimeMillis()
        tapAction(question()!!, "Hide 30 min")
        assertNull(main())
        assertNull(question())
        assertTrue(QuickAdd.notificationOn(c))
        val alarm = wakeAlarm()!!
        assertTrue(alarm.triggerAtMs in before + QuickAdd.SNOOZE_MS..System.currentTimeMillis() + QuickAdd.SNOOZE_MS)
        // Still hidden through changes in the meantime.
        Store.refresh(c)
        assertNull(main())

        snoozeOver()
        receive(QuickAdd.WAKE)
        assertNotNull(main())
        // The answer stays (N4MX2i8V: the question must not come back, whatever the answer): from now on a
        // swipe hides it for 30 minutes, and it never asks again.
        hiddenOnEverySwipe()
        // Stored, so an app restart or a reboot keeps it.
        assertTrue(Store.prefs(c).getBoolean("quickAddHides", false))
        // Settings switched off and on starts afresh.
        QuickAdd.setNotification(c, false)
        QuickAdd.setNotification(c, true)
        asksAtTheThirdSwipe()
    }

    /** Swiped away, a few times over: hidden for 30 minutes each time, then back, never asked. */
    private fun hiddenOnEverySwipe() {
        repeat(4) {
            val before = System.currentTimeMillis()
            swipe()
            assertNull(main())
            assertNull(question())
            // (Hidden by a snooze of its own, not just gone.)
            assertTrue(QuickAdd.snoozedUntil(c) >= before + QuickAdd.SNOOZE_MS)
            Store.refresh(c)
            assertNull(main())
            snoozeOver()
            receive(QuickAdd.WAKE)
            assertNotNull(main())
        }
    }

    @Test
    fun theQuestionSwipedAwayHidesItOnceThenThreeSwipesBeforeItAsks() {
        snapshot("lists" to JSONArray())
        QuickAdd.setNotification(c, true)
        repeat(3) { swipe() }
        nm.cancel(QuickAdd.QUESTION_ID)
        receive(QuickAdd.QUESTION_DISMISSED)
        assertNull(main())
        assertNotNull(wakeAlarm())

        snoozeOver()
        receive(QuickAdd.WAKE)
        assertNotNull(main())
        // Not an answer (Clear all does it too), but it asked again at the very next swipe
        // (N4MX2i8V): three swipes again first.
        assertFalse(Store.prefs(c).getBoolean("quickAddHides", false))
        asksAtTheThirdSwipe()
    }

    @Test
    fun aSnoozeLostToARebootIsArmedAgain() {
        snapshot("lists" to JSONArray())
        QuickAdd.setNotification(c, true)
        repeat(3) { swipe() }
        tapAction(question()!!, "Hide 30 min")
        // A reboot drops alarms and pending intents; the boot refreshes the notification.
        val pi = PendingIntent.getBroadcast(c, 6, Intent(c, QuickAdd::class.java).setAction(QuickAdd.WAKE), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_NO_CREATE)!!
        c.getSystemService(AlarmManager::class.java).cancel(pi)
        pi.cancel()
        assertNull(wakeAlarm())
        Store.refresh(c)
        assertNull(main())
        assertNotNull(wakeAlarm())
    }

    @Test
    fun turnOffOffersAnUndo() {
        snapshot("lists" to JSONArray())
        QuickAdd.setNotification(c, true)
        repeat(3) { swipe() }
        tapAction(question()!!, "Turn off")
        assertFalse(QuickAdd.notificationOn(c))
        assertNull(main())
        // In the question's place, for a while.
        val undo = question()!!
        assertEquals("“Ensydo · Today” turned off", shadowOf(undo).contentTitle.toString())
        assertEquals(listOf("Undo"), undo.actions.map { it.title.toString() })
        assertEquals(QuickAdd.UNDO_MS, undo.timeoutAfter)

        tapAction(undo, "Undo")
        assertTrue(QuickAdd.notificationOn(c))
        assertNotNull(main())
        assertNull(question())
        // As if newly switched on: the free swipes again.
        swipe()
        assertNotNull(main())
    }

    @Test
    fun switchingItInSettingsEndsQuestionAndSnooze() {
        snapshot("lists" to JSONArray())
        QuickAdd.setNotification(c, true)
        repeat(3) { swipe() }
        QuickAdd.setNotification(c, false)
        assertNull(question())
        QuickAdd.setNotification(c, true)
        assertNotNull(main())

        repeat(3) { swipe() }
        tapAction(question()!!, "Hide 30 min")
        assertNull(main())
        QuickAdd.setNotification(c, true)
        assertNotNull(main())
    }

    @Test
    fun loggingOutTakesTheQuestionAway() {
        snapshot("lists" to JSONArray())
        QuickAdd.setNotification(c, true)
        repeat(3) { swipe() }
        Store.clear(c)
        assertNull(question())
        assertNull(main())
        // An answer goes too: logged in again, it asks again.
        snapshot("lists" to JSONArray())
        QuickAdd.refreshNotification(c)
        repeat(3) { swipe() }
        tapAction(question()!!, "Show again")
        Store.clear(c)
        snapshot("lists" to JSONArray())
        QuickAdd.refreshNotification(c)
        asksAtTheThirdSwipe()
    }

    @Test
    fun noNotificationWhenLoggedOut() {
        QuickAdd.setNotification(c, true)
        assertEquals(0, shadowOf(nm).allNotifications.size)
    }

    @Test
    fun replyFieldQueuesTheText() {
        val intent = Intent(c, QuickAdd::class.java).setAction(QuickAdd.ADD)
        val results = Bundle().apply { putCharSequence("title", "  Call mum  ") }
        RemoteInput.addResultsToIntent(arrayOf(RemoteInput.Builder("title").build()), intent, results)
        QuickAdd().onReceive(c, intent)
        waitFor { queued().isNotEmpty() }
        assertEquals("Call mum", queued().single().getString("title"))
    }

    @Test
    fun emptyReplyQueuesNothing() {
        val intent = Intent(c, QuickAdd::class.java).setAction(QuickAdd.ADD)
        RemoteInput.addResultsToIntent(arrayOf(RemoteInput.Builder("title").build()), intent, Bundle().apply { putCharSequence("title", "  ") })
        QuickAdd().onReceive(c, intent)
        Thread.sleep(200)
        assertNull(queued().firstOrNull())
    }

    private fun main(): Notification? = shadowOf(nm).getNotification(7302)

    private fun question(): Notification? = shadowOf(nm).getNotification(QuickAdd.QUESTION_ID)

    private fun receive(action: String) = QuickAdd().onReceive(c, Intent(c, QuickAdd::class.java).setAction(action))

    /** Swiped away by hand: gone, then its delete intent. */
    private fun swipe() {
        val n = main()!!
        nm.cancel(7302)
        receive(shadowOf(n.deleteIntent).savedIntent.action!!)
    }

    private fun tapAction(n: Notification, title: String) {
        val a = n.actions.single { it.title.toString() == title }
        receive(shadowOf(a.actionIntent).savedIntent.action!!)
    }

    private fun wakeAlarm() = shadowOf(c.getSystemService(AlarmManager::class.java)).scheduledAlarms
        .singleOrNull { shadowOf(it.operation).savedIntent.action == QuickAdd.WAKE }

    private fun snoozeOver() {
        Store.prefs(c).edit().putLong("quickAddSnoozedUntil", System.currentTimeMillis() - 1).apply()
    }

    /** onReceive works on its own thread. */
    private fun waitFor(ok: () -> Boolean) {
        val until = System.currentTimeMillis() + 5000
        while (!ok() && System.currentTimeMillis() < until) {
            ShadowLooper.idleMainLooper()
            Thread.sleep(20)
        }
    }
}
