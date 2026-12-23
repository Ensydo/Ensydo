package com.ensydo.nativeapp.screens.settings

import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.account.Telemetry
import org.junit.Assert.assertEquals
import org.junit.Test

/** Settings › Privacy's switches (PrivacySwitches): diagnostics on the server, reports synced. */
class PrivacySwitchesComposeTest : NotesComposeTest() {
    private val telemetrySent = mutableListOf<Boolean>()
    private val synced = mutableListOf<Pair<String, Any>>()
    private val usageSent = mutableListOf<Boolean>()

    private fun show(telemetry: Telemetry?, model: SettingsModel?, failed: Boolean = false, usage: Boolean? = null) {
        rule.setContent {
            EnsydoTheme {
                PrivacySwitches(telemetry, failed, { telemetrySent += it }, model, { k, v -> synced += k to v }, usage = usage, onUsage = { usageSent += it })
            }
        }
    }

    // @feature:settings.diagnostics
    @Test
    fun sendDiagnosticsGoesToTheServer() {
        show(Telemetry(available = true, on = false), SettingsModel())
        rule.onNodeWithTag("settings-telemetry").assertIsOff()
        rule.onNodeWithTag("settings-telemetry").performClick()
        rule.waitForIdle()
        assertEquals(listOf(true), telemetrySent)
        assertEquals(0, count("settings-telemetry-error"))
    }

    // @feature:settings.diagnostics
    @Test
    fun aServerThatCollectsNoneHasNoSwitch() {
        show(Telemetry(available = false, on = false), null)
        assertEquals(0, count("settings-telemetry"))
        assertEquals(0, count("settings-ask-reports"))
        assertEquals(0, count("settings-usage-stats"))
    }

    // @feature:settings.privacy-security
    @Test
    fun usageStatisticsAreThisDevicesChoiceWhereTheServerTakesThem() {
        show(Telemetry(available = false, on = false, usageStats = true), null, usage = null)
        rule.onNode(hasTestTag("settings-usage-stats") and inSight).assertIsOff().performClick()
        rule.waitForIdle()
        assertEquals(listOf(true), usageSent)
    }

    // @feature:settings.privacy-security
    @Test
    fun aYesShowsTheUsageSwitchOn() {
        show(Telemetry(available = true, on = false, usageStats = true), null, usage = true)
        rule.onNode(hasTestTag("settings-usage-stats") and inSight).assertIsOn()
    }

    // @feature:settings.diagnostics
    @Test
    fun aChangeThatDidntReachTheServerSaysSo() {
        show(Telemetry(available = true, on = true), null, failed = true)
        rule.onNodeWithTag("settings-telemetry").assertIsOn()
        assertEquals(1, count("settings-telemetry-error"))
    }

    // @feature:settings.privacy-security
    @Test
    fun theReportSwitchesAreSynced() {
        show(null, SettingsModel(askReports = true, alwaysReports = false))
        assertEquals(0, count("settings-telemetry"))
        rule.onNodeWithTag("settings-ask-reports").assertIsOn()
        rule.onNodeWithTag("settings-ask-reports").performClick()
        rule.onNodeWithTag("settings-always-reports").performClick()
        rule.waitForIdle()
        assertEquals(listOf<Pair<String, Any>>("askReports" to false, "alwaysReports" to true), synced)
    }
}
