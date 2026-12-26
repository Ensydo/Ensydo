package com.ensydo.nativeapp.screens.settings

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import android.os.LocaleList
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.reminders.NoticeGroup
import com.ensydo.nativeapp.reminders.Notices
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LanguageChoice
import com.ensydo.nativeapp.ui.LanguageStore
import com.ensydo.nativeapp.ui.dates.ReminderWord
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** A Settings screen's synced model with the core's notification pickers (settings.rs `notify`). */
internal fun notifySample(): SettingsModel {
    val before = { m: Int, unit: String, amount: Int -> ReminderChoice(m, ReminderWord(if (m == 0) "onTime" else "before", amount, unit, null)) }
    val reminders = listOf(
        ReminderChoice(null, null),
        before(0, "minute", 0),
        before(-5, "minute", 5),
        before(-15, "minute", 15),
        before(-30, "minute", 30),
        before(-60, "hour", 1),
        before(-120, "hour", 2),
        before(-1440, "day", 1),
    )
    val times = listOf("07:00", "08:00", "09:00", "10:00", "12:00", "18:00", "20:00")
    return SettingsModel(
        notifyAll = true,
        notifyOwnDevices = false,
        notify = NotifyChoices(
            reminders = reminders,
            reminder = reminders[3],
            nudges = listOf(NudgeChoice("off", null)) + listOf("daily", "weekdays").flatMap { d -> times.map { NudgeChoice(d, it) } },
            nudge = NudgeChoice("daily", "09:00"),
            streaks = listOf(null, "12:00", "15:00", "17:00", "18:00", "19:00", "20:00", "21:00", "22:00"),
            streak = "18:00",
        ),
    )
}

/** Settings › Notifications and Language: the synced pickers go to the core, the device's rows to Android. */
class SettingsNotifyComposeTest : NotesComposeTest() {
    private val sent = mutableListOf<Pair<String, Any>>()
    private val changes = mutableListOf<Map<String, Any>>()
    private var language: LanguageChoice? = null
    private var device = 0
    private var tests = 0

    private fun show(synced: SettingsModel? = notifySample(), notify: DeviceNotify = DeviceNotify(), spoken: LanguageChoice? = null, page: String = "notifications") {
        rule.setContent {
            EnsydoTheme {
                SettingsContent(
                    Appearance(),
                    synced,
                    remember { Chrome() },
                    {},
                    { k, v -> sent += k to v },
                    { changes += it },
                    language = spoken,
                    onLanguage = { language = it },
                    device = notify,
                    onDevice = { device++ },
                    onTest = { tests++ },
                    onQuickAdd = { quickAdd += it },
                    page = page,
                )
            }
        }
    }

    private val quickAdd = mutableListOf<Boolean>()

    // @feature:capture.quick-add-notification
    @Test
    fun theQuickAddNotificationIsASwitch() {
        show(notify = DeviceNotify(allowed = true, quickAdd = true))
        scrollTo("settings-quick-add-notification")
        rule.onNodeWithTag("settings-quick-add-notification").assertIsOn().performClick()
        assertEquals(listOf(false), quickAdd)
    }

    private fun scrollTo(tag: String) {
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag(tag))
    }

    // @feature:settings.notifications @feature:reminders.default
    @Test
    fun theDefaultReminderGoesToTheCore() {
        show()
        scrollTo("settings-default-reminder")
        rule.onNodeWithTag("settings-default-reminder-value", useUnmergedTree = true).assertTextEquals("15 minutes before")
        rule.onNodeWithTag("settings-default-reminder").performClick()
        rule.onNodeWithTag("settings-default-reminder--60").assertTextEquals("1 hour before")
        rule.onNodeWithTag("settings-default-reminder--60").performClick()
        rule.waitForIdle()
        assertEquals(0, count("settings-default-reminder-dialog"))
        rule.onNodeWithTag("settings-default-reminder").performClick()
        rule.onNodeWithTag("settings-default-reminder-off").performClick()
        rule.waitForIdle()
        assertEquals(listOf<Pair<String, Any>>("defaultReminder" to -60, "defaultReminder" to JSONObject.NULL), sent)
    }

    // @feature:settings.notifications @feature:reminders.overdue-digest
    @Test
    fun theOverdueDigestAndTheStreakGoToTheCore() {
        show()
        scrollTo("settings-streak-reminder")
        rule.onNodeWithTag("settings-overdue-nudge").performClick()
        rule.onNodeWithTag("settings-overdue-nudge-weekdays-18:00").performScrollTo().performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("settings-streak-reminder").performClick()
        rule.onNodeWithTag("settings-streak-reminder-off").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("settings-overdue-nudge").performClick()
        rule.onNodeWithTag("settings-overdue-nudge-off").performClick()
        rule.waitForIdle()
        // A pick is one change, with its days and time together.
        assertEquals(
            listOf(
                mapOf("overdueNudge" to "weekdays", "overdueNudgeTime" to "18:00"),
                mapOf("streakReminder" to "off"),
                mapOf("overdueNudge" to "off"),
            ),
            changes,
        )
        assertTrue(sent.isEmpty())
    }

    // @feature:settings.notifications
    @Test
    fun theActivitySwitchesGoToTheCore() {
        show()
        scrollTo("settings-notify-all")
        rule.onNodeWithTag("settings-notify-all").assertIsOn()
        rule.onNodeWithTag("settings-notify-assigned").performClick()
        rule.onNodeWithTag("settings-notify-all").performClick()
        scrollTo("settings-notify-own-devices")
        rule.onNodeWithTag("settings-notify-own-devices").assertIsOff()
        rule.onNodeWithTag("settings-notify-own-devices").performClick()
        rule.waitForIdle()
        assertEquals(listOf<Pair<String, Any>>("notifyAssigned" to false, "notifyAll" to false, "notifyOwnDevices" to true), sent)
        // Nothing shown ahead of the core.
        rule.onNodeWithTag("settings-notify-assigned").assertIsOn()
    }

    // @feature:settings.notifications
    @Test
    fun thisDevicesNotificationsAreAndroids() {
        show(notify = DeviceNotify(allowed = true))
        scrollTo("settings-notifications-test")
        rule.onNodeWithTag("settings-notifications-here").assertIsOn()
        rule.onNodeWithTag("settings-notifications-test").performClick()
        rule.onNodeWithTag("settings-notifications-here").performClick()
        rule.waitForIdle()
        assertEquals(1, tests)
        assertEquals(1, device)
        assertTrue(sent.isEmpty() && changes.isEmpty())
    }

    // @feature:settings.notifications
    @Test
    fun offNoTestAndAFailedTestSaysSo() {
        show(notify = DeviceNotify(allowed = false, testFailed = true))
        scrollTo("settings-notifications-here")
        rule.onNodeWithTag("settings-notifications-here").assertIsOff()
        assertEquals(0, count("settings-notifications-test"))
        assertEquals(1, count("settings-notifications-test-failed"))
    }

    // @feature:settings.notifications
    @Test
    fun theSyncedRowsWaitForTheCore() {
        show(synced = null, notify = DeviceNotify(allowed = true))
        scrollTo("settings-notifications-here")
        assertEquals(0, count("settings-default-reminder"))
        assertEquals(0, count("settings-notify-all"))
    }

    // @feature:settings.notifications
    @Test
    fun theDevicesStateIsReadOffTheMainThread() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        shadowOf(app).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
        val device = NotifyDevice(app)
        device.refresh()
        await { device.state.value.allowed != null }
        assertEquals(DeviceNotify(allowed = true, asks = true, quickAdd = true), device.state.value.copy(health = null))
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        shadowOf(app.getSystemService(NotificationManager::class.java)).setNotificationsEnabled(false)
        device.refresh()
        await { device.state.value.allowed == false }
        assertFalse(device.state.value.asks)
    }

    // @feature:settings.notifications
    @Test
    fun theTestNotificationShowsOnTheRemindersChannel() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val nm = app.getSystemService(NotificationManager::class.java)
        var shown = false
        Thread { shown = Notices.test(app) }.apply { start() }.join()
        assertTrue(shown)
        val n = shadowOf(nm).allNotifications.single { !NoticeGroup.isSummary(it) }
        assertEquals("Test reminder", n.extras.getString("android.title"))
        shadowOf(nm).setNotificationsEnabled(false)
        Thread { shown = Notices.test(app) }.apply { start() }.join()
        assertFalse(shown)
    }

    // @feature:settings.language
    @Test
    fun theLanguageIsChosenHere() {
        show(spoken = LanguageChoice.System, page = "general")
        scrollTo("settings-language")
        rule.onNodeWithTag("settings-language-value", useUnmergedTree = true).assertTextEquals("Like the system")
        rule.onNodeWithTag("settings-language").performClick()
        rule.onNodeWithTag("settings-language-de").assertTextEquals("Deutsch")
        rule.onNodeWithTag("settings-language-de").performClick()
        rule.waitForIdle()
        assertEquals(LanguageChoice.Deutsch, language)
        assertEquals(0, count("settings-language-dialog"))
    }

    // @feature:settings.language
    @Test
    fun noChoiceNoRow() {
        show(spoken = null, page = "general")
        rule.onNodeWithTag("route-settings-general").assertExists()
        assertEquals(0, count("settings-language"))
    }

    // @feature:settings.language
    @Test
    @Config(qualifiers = "de")
    fun inGermanTheRowsAreGerman() {
        show(spoken = LanguageChoice.Deutsch, page = "general")
        scrollTo("settings-language")
        rule.onNodeWithTag("settings-language-value", useUnmergedTree = true).assertTextEquals("Deutsch")
        assertTrue(rule.onAllNodesWithText("Sprache & Region").fetchSemanticsNodes().isNotEmpty())
    }

    // @feature:settings.language
    @Test
    fun theStoreKeepsTheChoiceInAndroidsPerAppLanguage() {
        var system = LocaleList.forLanguageTags("de-AT")
        val store = LanguageStore(
            object : LanguageStore.Locales {
                override fun get() = system
                override fun set(list: LocaleList) {
                    system = list
                }
            },
        )
        store.load()
        await { store.state.value != null }
        assertEquals(LanguageChoice.Deutsch, store.state.value)
        store.set(LanguageChoice.System)
        assertEquals(LanguageChoice.System, store.state.value)
        await { system.isEmpty }
        store.set(LanguageChoice.English)
        await { system.toLanguageTags() == "en" }
        assertEquals(LanguageChoice.System, LanguageStore.choiceOf(LocaleList.forLanguageTags("fr")))
    }

    // @feature:settings.language
    @Test
    fun aLoadReadsAgainAndAChoiceMadeMeanwhileWins() {
        var system = LocaleList.forLanguageTags("en")
        val reading = java.util.concurrent.CountDownLatch(1)
        var hold = false
        val store = LanguageStore(
            object : LanguageStore.Locales {
                override fun get(): LocaleList {
                    if (hold) reading.await()
                    return system
                }

                override fun set(list: LocaleList) {
                    system = list
                }
            },
        )
        store.load()
        await { store.state.value == LanguageChoice.English }
        // Changed on the system's App languages page: the next load (a resume) reads it.
        system = LocaleList.forLanguageTags("de")
        store.load()
        await { store.state.value == LanguageChoice.Deutsch }
        // A read under way when the user picks: the pick stays.
        hold = true
        store.load()
        store.set(LanguageChoice.System)
        reading.countDown()
        await { system.isEmpty }
        hold = false
        Thread.sleep(50)
        assertEquals(LanguageChoice.System, store.state.value)
    }
}
