package com.ensydo.nativeapp.reminders

import android.Manifest
import android.app.AlarmManager
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.provider.Settings
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.settings.DeviceNotify
import com.ensydo.nativeapp.screens.settings.SettingsContent
import com.ensydo.nativeapp.screens.settings.notifySample
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.shared.Alarms
import com.ensydo.shared.Vault
import javax.crypto.KeyGenerator
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.robolectric.Shadows.shadowOf

/**
 * On this phone (Settings › Notifications) and asking for notifications: the checks are the
 * system's, each Fix opens its page, the test reminder comes through an alarm, and the permission
 * is asked once, with why first, when there's a reminder to fire.
 */
class DeviceHealthTest : NotesComposeTest() {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val fixes = mutableListOf<HealthFix>()
    private var later = 0

    @Before
    fun setUp() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        offMain { Notices.clear(app) }
    }

    private fun <T> offMain(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    private val healthy = DeviceHealth(notifications = true, exactAlarms = true, unrestricted = true, keptIfUnused = true, restricted = false, next = null)

    private fun show(device: DeviceNotify, scroll: Boolean = true) {
        rule.setContent {
            EnsydoTheme {
                SettingsContent(
                    Appearance(),
                    notifySample(),
                    remember { Chrome() },
                    {},
                    device = device,
                    onFix = { fixes += it },
                    onTestLater = { later++ },
                    page = "notifications",
                )
            }
        }
        if (scroll) rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("native-test"))
    }

    // @feature:reminders.device-health
    @Test
    fun aCheckThatFailsHasItsFix() {
        show(DeviceNotify(allowed = true, health = healthy.copy(exactAlarms = false, unrestricted = false, keptIfUnused = false, restricted = true)))
        assertEquals(0, count("health-notifications-fix"))
        rule.onNodeWithTag("health-exact-fix").performClick()
        rule.onNodeWithTag("health-battery-fix").performClick()
        rule.onNodeWithTag("health-unused-fix").performClick()
        rule.onNodeWithTag("health-restricted-fix").performClick()
        rule.waitForIdle()
        assertEquals(listOf(HealthFix.ExactAlarms, HealthFix.Battery, HealthFix.Unused, HealthFix.Battery), fixes)
    }

    // @feature:reminders.device-health
    @Test
    fun allWellSaysSoAndSendsATestReminder() {
        show(DeviceNotify(allowed = true, health = healthy.copy(next = "Call mom" to 1_766_480_400_000L)))
        listOf("health-notifications", "health-exact", "health-battery", "health-unused").forEach { assertEquals(0, count("$it-fix")) }
        assertEquals(0, count("health-restricted"))
        rule.onNodeWithTag("health-next").assertIsDisplayed()
        rule.onNodeWithTag("native-test").performClick()
        rule.waitForIdle()
        assertEquals(1, later)
        assertEquals(0, count("native-test-sent"))
    }

    // @feature:reminders.device-health
    @Test
    fun noChecksBeforeTheyreRead() {
        show(DeviceNotify(allowed = true), scroll = false)
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("settings-notify-own-devices"))
        assertEquals(0, count("native-health"))
    }

    // @feature:reminders.device-health
    @Test
    fun theChecksAreTheSystems() {
        val h = offMain { Health.read(app) }
        assertTrue(h.notifications)
        assertNull(h.next)
        // The reminders' channel turned off counts as off, and its Fix opens that channel's page.
        val nm = app.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(Alarms.CHANNEL, "Reminders", NotificationManager.IMPORTANCE_NONE))
        assertFalse(offMain { Health.read(app) }.notifications)
        assertEquals(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS, offMain { Health.fix(app, HealthFix.Notifications) }.first().action)
        assertEquals(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS, Health.fix(app, HealthFix.Battery).first().action)
        // The app's details page when the phone has no page of its own for it.
        assertEquals(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Health.fix(app, HealthFix.Battery).last().action)
    }

    // @feature:reminders.device-health
    @Test
    fun theRoutinesChannelAndABlockedGroupCountToo() {
        val nm = app.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(Alarms.CHANNEL, "Reminders", NotificationManager.IMPORTANCE_HIGH))
        // A routine's reminders come on their own channel: that one off is off too, and its Fix opens it.
        nm.createNotificationChannel(NotificationChannel(Alarms.ROUTINES_CHANNEL, "Routines", NotificationManager.IMPORTANCE_NONE))
        assertFalse(offMain { Health.read(app) }.notifications)
        assertEquals(Alarms.ROUTINES_CHANNEL, offMain { Health.fix(app, HealthFix.Notifications) }.first().getStringExtra(Settings.EXTRA_CHANNEL_ID))
        // (Only the user turns a channel back on: here, gone and made again.)
        nm.deleteNotificationChannel(Alarms.ROUTINES_CHANNEL)
        assertTrue(offMain { Health.read(app) }.notifications)
        // A channel in a group the system blocked (Android 9 on).
        val group = android.app.NotificationChannelGroup("g", "Group")
        org.robolectric.util.ReflectionHelpers.setField(group, "mBlocked", true)
        nm.createNotificationChannelGroup(group)
        nm.createNotificationChannel(NotificationChannel(Alarms.CHANNEL, "Reminders", NotificationManager.IMPORTANCE_HIGH).apply { this.group = "g" })
        assertEquals(Alarms.CHANNEL, offMain { NotifyAsk.offChannel(app) })
    }

    // @feature:reminders.device-health
    @Test
    fun theTestReminderIsntSentWhileNotificationsAreOff() {
        shadowOf(app.getSystemService(NotificationManager::class.java)).setNotificationsEnabled(false)
        val vm = com.ensydo.nativeapp.screens.settings.NotifyDevice(app)
        vm.testLater()
        await { vm.state.value.testFailed }
        val s = vm.state.value
        assertFalse(s.testSent)
        assertEquals(false, s.allowed)
        assertEquals(false, s.health?.notifications)
        assertTrue(shadowOf(app.getSystemService(AlarmManager::class.java)).scheduledAlarms.isEmpty())
    }

    // @feature:reminders.device-health
    @Test
    fun theNextReminderIsTheAlarmsNext() {
        val at = (System.currentTimeMillis() / 60_000L + 90) * 60_000L
        val alarm = JSONObject().put("id", "t1").put("at", at).put("source", "start").put("occ", "")
            .put("local", Alarms.wallClock(at)).put("subject", JSONObject().put("title", "Call mom").put("habit", false).put("listName", "").put("inbox", true))
        offMain { AlarmBook.save(app, JSONObject().put("screen", "alarms").put("reminders", JSONArray().put(alarm)).put("nudges", JSONArray()).toString()) }
        assertEquals("Call mom" to at, offMain { Health.read(app) }.next)
    }

    // @feature:reminders.device-health
    @Test
    fun howLateTheLastReminderCameIsKept() {
        fun late() = offMain { Health.read(app) }.lastLate
        assertNull(late())
        // (Reminders are at whole minutes.)
        val at = (System.currentTimeMillis() / 60_000L - 2) * 60_000L
        val alarm = JSONObject().put("id", "t1").put("at", at).put("source", "start").put("occ", "")
            .put("local", Alarms.wallClock(at)).put("subject", JSONObject().put("title", "Call mom").put("habit", false).put("listName", "").put("inbox", true))
        // The same reminder, as if it came for the first time.
        fun comes(): Long? {
            offMain {
                AlarmBook.clear(app)
                AlarmBook.prefs(app).edit().putLong("since", at - 60_000L).putString("sinceLocal", Alarms.wallClock(at - 60_000L)).commit()
                AlarmBook.save(app, JSONObject().put("screen", "alarms").put("reminders", JSONArray().put(alarm)).put("nudges", JSONArray()).toString())
                Notices.arm(app)
            }
            return late()
        }
        assertTrue("${comes()}", late()!! in 120L..190L)
        // The routines' channel off says nothing of the tasks' reminders; their own does.
        val nm = app.getSystemService(NotificationManager::class.java)
        nm.deleteNotificationChannel(Alarms.ROUTINES_CHANNEL)
        nm.createNotificationChannel(NotificationChannel(Alarms.ROUTINES_CHANNEL, "Routines", NotificationManager.IMPORTANCE_NONE))
        assertTrue("${comes()}", late()!! in 120L..190L)
        nm.deleteNotificationChannel(Alarms.CHANNEL)
        nm.createNotificationChannel(NotificationChannel(Alarms.CHANNEL, "Reminders", NotificationManager.IMPORTANCE_NONE))
        assertNull(comes())
        nm.deleteNotificationChannel(Alarms.CHANNEL)
        nm.deleteNotificationChannel(Alarms.ROUTINES_CHANNEL)
        // The test one counts as well: it comes the same way.
        offMain {
            Health.testLater(app, System.currentTimeMillis() - Health.TEST_IN_MS)
            AlarmReceiver.handle(app, Intent(AlarmReceiver.TEST), AlarmReceiver.TEST)
        }
        assertTrue("${late()}", late()!! in 0L..10L)
        offMain { AlarmBook.clear(app) }
        assertNull(late())
    }

    // @feature:reminders.device-health
    @Test
    fun whatHappenedLastIsSaid() {
        show(DeviceNotify(allowed = true, health = healthy.copy(background = BackgroundRuns(1_766_480_400_000L to BackgroundSync.Outcome.Failed), lastLate = 4)))
        rule.onNodeWithTag("health-last-run").assertTextContains("Last background sync: ", substring = true).assertTextContains("(failed)", substring = true)
        rule.onNodeWithTag("health-last-shown").assertTextContains("Last reminder came 4 s after its time")
    }

    // @feature:reminders.device-health
    @Test
    fun noBackgroundSyncYetIsSaidOnlyWhereItsSet() {
        var health by mutableStateOf(healthy.copy(background = BackgroundRuns(null)))
        rule.setContent { EnsydoTheme { SettingsContent(Appearance(), notifySample(), remember { Chrome() }, {}, device = DeviceNotify(allowed = true, health = health), page = "notifications") } }
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("native-test"))
        rule.onNodeWithTag("health-last-run").assertTextContains("No background sync yet")
        assertEquals(0, count("health-last-shown"))
        health = healthy
        rule.waitForIdle()
        assertEquals(0, count("health-last-run"))
    }

    // @feature:reminders.device-health
    @Test
    fun theTestReminderComesThroughAnAlarm() {
        val now = System.currentTimeMillis()
        offMain { Health.testLater(app, now) }
        val am = shadowOf(app.getSystemService(AlarmManager::class.java))
        val next = am.scheduledAlarms.single()
        assertEquals(now + Health.TEST_IN_MS, next.triggerAtMs)
        // It fires: the test notification on the reminders' channel.
        offMain { AlarmReceiver.handle(app, Intent(AlarmReceiver.TEST), AlarmReceiver.TEST) }
        assertEquals("Test reminder", shadowOf(app.getSystemService(NotificationManager::class.java)).allNotifications.single { !NoticeGroup.isSummary(it) }.extras.getString("android.title"))
    }

    // @feature:reminders.notifications
    @Test
    fun theReasonComesFirstOnceThereIsAReminder() {
        shadowOf(app).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
        offMain { app.getSharedPreferences("ensydo-notify", 0).edit().clear().commit() }
        val alarms = MutableStateFlow(false)
        rule.setContent { EnsydoTheme { NotifyExplain(alarms) } }
        rule.waitForIdle()
        assertEquals(0, count("notify-explain"))
        alarms.value = true
        await { count("notify-explain") == 1 }
        rule.onNodeWithTag("notify-explain-skip").performClick()
        rule.waitForIdle()
        assertEquals(0, count("notify-explain"))
        // Skipped: not asked by itself again.
        await { offMain { NotifyAsk.asked(app) } }
    }

    // @feature:reminders.notifications
    @Test
    fun aTasksRemindersSayWhenTheyCantShow() {
        var turned = 0
        rule.setContent { EnsydoTheme { NotificationsOff({ turned++ }) } }
        rule.onNodeWithTag("reminders-notifications-on").performClick()
        rule.waitForIdle()
        assertEquals(1, turned)
    }

    // @feature:reminders.notifications
    @Test
    fun theNoteReadsWhetherTheyreAllowed() {
        shadowOf(app.getSystemService(NotificationManager::class.java)).setNotificationsEnabled(false)
        rule.setContent { EnsydoTheme { NotificationsOffNote() } }
        await { count("reminders-notifications-off") == 1 }
    }
}
