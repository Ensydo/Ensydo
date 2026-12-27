package com.ensydo.nativeapp.ui.account

import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/** Settings › Account's signed-in devices and the privacy note's row. */
class DevicesComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()

    private fun section(state: AccountSettingsState) = rule.setContent {
        EnsydoTheme {
            // Settings' list scrolls; so does this.
            Column(Modifier.verticalScroll(rememberScrollState())) {
            AccountSettingsSection(
                state,
                "a@example.com",
                onShown = { taps += "shown" },
                onFormOpened = {},
                onSendCode = {},
                onConfirmEmail = {},
                onChangePassword = { _, _ -> },
                onLogOutDevice = { taps += "logout:${it.id}" },
                onLogOutOthers = { taps += "others" },
                onPrivacyOpened = { taps += "privacy" },
            )
            }
        }
    }

    // @feature:account.logout-others
    @Test
    fun devicesAreListedThisOneFirstAndMarked() {
        section(AccountSettingsState(emailVerified = true, devices = sampleDevices))
        assertEquals(3, rule.onAllNodesWithTag("device").fetchSemanticsNodes().size)
        rule.onNodeWithText("Firefox on Android").assertIsDisplayed()
        rule.onNodeWithText("Chrome on Windows").assertIsDisplayed()
        rule.onNodeWithText("Command line").assertIsDisplayed()
        rule.onNodeWithTag("device-this", useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithText("Last active just now · logged in 3 days ago").assertIsDisplayed()
        rule.onNodeWithText("Last active 5 minutes ago · logged in 2 hours ago").assertIsDisplayed()
    }

    /** Each device's row is its button: it says which one and, for TalkBack, what a tap does (eTJgNVCf, B5TGSvA3). */
    // @feature:account.logout-others
    @Test
    fun logOutSaysWhichDevice() {
        section(AccountSettingsState(emailVerified = true, devices = sampleDevices))
        val rows = rule.onAllNodesWithTag("device-logout")
        assertEquals(sampleDevices.rows.size, rows.fetchSemanticsNodes().size)
        rows[1].assertTextContains("Chrome on Windows")
        assertEquals("Log out", rows[1].fetchSemanticsNode().config[SemanticsActions.OnClick].label)
    }

    // @feature:account.logout-others
    @Test
    fun logOutAsksThenEndsThatDevice() {
        section(AccountSettingsState(emailVerified = true, devices = sampleDevices))
        // Another device is asked about here, by its name; this phone's own by the app (LogoutAskDialog).
        rule.onAllNodesWithTag("device-logout")[1].performClick()
        rule.onNodeWithText("Log out Chrome on Windows?").assertIsDisplayed()
        rule.onNodeWithTag("device-logout-cancel").performClick()
        assertEquals(0, count("device-logout-dialog"))
        assertEquals(listOf("shown"), taps)
        rule.onAllNodesWithTag("device-logout")[1].performClick()
        rule.onNodeWithTag("device-logout-confirm").performClick()
        assertEquals(0, count("device-logout-dialog"))
        rule.onAllNodesWithTag("device-logout")[0].performClick()
        assertEquals(listOf("shown", "logout:s2", "logout:s1"), taps)
    }

    // @feature:account.logout-others
    @Test
    fun logOutAllOthersAsksFirst() {
        section(AccountSettingsState(emailVerified = true, devices = sampleDevices))
        rule.onNodeWithTag("devices-logout-others").performScrollTo().performClick()
        rule.onNodeWithText("Log out the 2 other devices? Each needs your password or a passkey to come back.").assertIsDisplayed()
        rule.onNodeWithTag("devices-logout-others-cancel").performClick()
        assertEquals(0, count("devices-logout-others-dialog"))
        assertEquals(listOf("shown"), taps)
        rule.onNodeWithTag("devices-logout-others").performClick()
        rule.onNodeWithTag("devices-logout-others-yes").performClick()
        assertEquals(listOf("shown", "others"), taps)
    }

    // @feature:account.logout-others
    @Test
    fun noOthersNoLogOutAll() {
        section(AccountSettingsState(emailVerified = true, devices = Devices(sampleDevices.rows.take(1), others = 0)))
        assertEquals(0, count("devices-logout-others"))
    }

    // @feature:account.logout-others
    @Test
    fun loadingAndFailuresAreSaid() {
        section(AccountSettingsState(emailVerified = true, devicesError = DevicesError.Load))
        rule.onNodeWithText("Couldn't load your devices. Are you offline?").assertIsDisplayed()
        assertEquals(0, count("devices-loading"))
    }

    // @feature:account.privacy-note
    @Test
    fun thePrivacyRowOpensTheNote() {
        section(AccountSettingsState(emailVerified = true, devices = sampleDevices))
        rule.onNodeWithTag("privacy-encryption").performScrollTo().assertIsDisplayed()
        rule.onNodeWithTag("privacy-server").performScrollTo().performClick()
        rule.onNodeWithTag("privacy-note").assertExists()
        rule.onNodeWithText("Only you can read").assertIsDisplayed()
        assertEquals(listOf("shown", "privacy"), taps)
    }
}

internal val sampleInstance = InstanceInfo("Ada Lovelace", "privacy@example.org", "on", usageStats = true, email = false, fcm = false)

internal val sampleDevices = Devices(
    listOf(
        DeviceRow("s1", DeviceName.Browser("Firefox", "Android"), mobile = true, current = true, active = null, created = Ago(3, Ago.Unit.Day)),
        DeviceRow("s2", DeviceName.Browser("Chrome", "Windows"), mobile = false, current = false, active = Ago(5, Ago.Unit.Minute), created = Ago(2, Ago.Unit.Hour)),
        DeviceRow("s3", DeviceName.Cli, mobile = false, current = false, active = Ago(1, Ago.Unit.Day), created = Ago(40, Ago.Unit.Day)),
    ),
    others = 2,
)
