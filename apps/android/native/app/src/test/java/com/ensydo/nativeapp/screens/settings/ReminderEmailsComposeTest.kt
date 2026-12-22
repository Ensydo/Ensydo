package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** Settings › Notifications' "Email me when a reminder is due" (a1jkqT0O): as the web's row. */
class ReminderEmailsComposeTest : NotesComposeTest() {
    private val toggled = mutableListOf<Boolean>()

    private fun show(emails: ReminderEmails?) {
        rule.setContent {
            EnsydoTheme {
                SettingsContent(
                    Appearance(),
                    notifySample(),
                    remember { Chrome() },
                    {},
                    device = DeviceNotify(allowed = true),
                    page = "notifications",
                    emails = emails,
                    onEmails = { toggled += it },
                )
            }
        }
    }

    private fun scrollTo(tag: String) {
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag(tag))
    }

    // @feature:reminders.email
    @Test
    fun theSwitchTurnsThemOnAndOff() {
        show(ReminderEmails(available = true, on = false, verified = true, email = "a@example.org"))
        scrollTo("settings-reminder-emails")
        rule.onNodeWithTag("settings-reminder-emails").assertIsOff().assertIsEnabled().performClick()
        rule.waitForIdle()
        assertEquals(listOf(true), toggled)
        // What the email says, to the address, and the limit.
        rule.onNodeWithText("To a@example.org. The email only says", substring = true).assertExists()
        rule.onNodeWithText("At most 50 reminder emails a day", substring = true).assertExists()
    }

    // @feature:reminders.email
    @Test
    fun onShowsOnAndATapTurnsThemOff() {
        show(ReminderEmails(available = true, on = true, verified = true, email = "a@example.org"))
        scrollTo("settings-reminder-emails")
        rule.onNodeWithTag("settings-reminder-emails").assertIsOn().performClick()
        rule.waitForIdle()
        assertEquals(listOf(false), toggled)
    }

    // @feature:reminders.email
    @Test
    fun anUnconfirmedAddressGetsNoneUntilConfirmed() {
        show(ReminderEmails(available = true, on = true, verified = false, email = "a@example.org"))
        scrollTo("settings-reminder-emails")
        rule.onNodeWithTag("settings-reminder-emails").assertIsOff().assertIsNotEnabled().performClick()
        rule.waitForIdle()
        assertEquals(emptyList<Boolean>(), toggled)
        rule.onNodeWithText("once you confirm it", substring = true).assertExists()
    }

    // @feature:reminders.email
    @Test
    fun aChangeOnItsWayWaits() {
        show(ReminderEmails(available = true, on = false, verified = true, email = "a@example.org", busy = true))
        scrollTo("settings-reminder-emails")
        rule.onNodeWithTag("settings-reminder-emails").assertIsNotEnabled()
    }

    // @feature:reminders.email
    @Test
    fun aFailedChangeSaysSo() {
        show(ReminderEmails(available = true, on = false, verified = true, email = "a@example.org", failed = true))
        scrollTo("settings-reminder-emails-failed")
        assertEquals(1, count("settings-reminder-emails-failed"))
    }

    // @feature:reminders.email
    @Test
    fun noRowWhereTheyCantBeSent() {
        show(ReminderEmails(available = false, on = false, verified = true, email = ""))
        scrollTo("settings-default-reminder")
        assertEquals(0, count("settings-reminder-emails"))
    }

    // @feature:reminders.email
    @Test
    fun noRowBeforeTheCoreSaid() {
        show(null)
        scrollTo("settings-default-reminder")
        assertEquals(0, count("settings-reminder-emails"))
    }

    @Test
    fun theCoresOutcomeParses() {
        val o = JSONObject("""{"outcome":"reminderEmails","available":true,"on":false,"verified":true,"email":"a@b.c"}""")
        assertEquals(ReminderEmails(available = true, on = false, verified = true, email = "a@b.c"), ReminderEmails.parse(o))
        assertEquals("", ReminderEmails.parse(JSONObject("""{"available":false,"on":false,"verified":true}""")).email)
    }
}
