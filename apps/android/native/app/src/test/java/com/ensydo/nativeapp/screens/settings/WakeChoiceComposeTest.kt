package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.push.Distributor
import com.ensydo.nativeapp.push.LastWake
import com.ensydo.nativeapp.push.WakeState
import com.ensydo.nativeapp.reminders.DeviceHealth
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Settings › Notifications › On this phone: how updates from other devices arrive, and the choice
 * of it (NativeHealth.svelte's `native-wake` and `wake-choice`): Automatic, each distributor, Off.
 */
// @feature:reminders.push-choice
class WakeChoiceComposeTest : NotesComposeTest() {
    private val picked = mutableListOf<String>()
    private val healthy = DeviceHealth(notifications = true, exactAlarms = true, unrestricted = true, keptIfUnused = true, restricted = false, next = null)
    private val ntfy = Distributor("io.heckel.ntfy", "ntfy")
    private val sunup = Distributor("org.unifiedpush.distributor.sunup", "Sunup")

    private fun show(wake: WakeState?) {
        rule.setContent {
            EnsydoTheme {
                SettingsContent(
                    Appearance(),
                    notifySample(),
                    remember { Chrome() },
                    {},
                    device = DeviceNotify(allowed = true, health = healthy, wake = wake),
                    onWake = { picked += it },
                    page = "notifications",
                )
            }
        }
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("native-test"))
    }

    @Test
    fun severalDistributorsArePickedFrom() {
        show(WakeState(distributors = listOf(ntfy, sunup)))
        rule.onNodeWithTag("native-wake-text").assertTextContains("Pick a push app below", substring = true)
        rule.onNodeWithTag("wake-choice-value", useUnmergedTree = true).assertTextContains("Automatic")
        rule.onNodeWithTag("wake-choice").performClick()
        listOf("auto", ntfy.id, sunup.id, "off").forEach { rule.onNodeWithTag("wake-choice-$it").assertIsDisplayed() }
        rule.onNodeWithTag("wake-choice-${sunup.id}").performClick()
        rule.waitForIdle()
        assertEquals(listOf(sunup.id), picked)
        assertEquals(0, count("wake-choice-dialog"))
    }

    @Test
    fun aDistributorReadyIsTicked() {
        show(
            WakeState(
                transport = "unifiedpush",
                distributor = ntfy,
                endpoint = "https://push.example/up/1",
                p256dh = "k",
                auth = "a",
                distributors = listOf(ntfy),
                lastWake = LastWake(1_766_480_400_000L, "unifiedpush", null),
            ),
        )
        rule.onNodeWithTag("native-wake-text").assertTextContains("arrive instantly (ntfy)", substring = true)
        rule.onNodeWithTag("native-last-wake").assertIsDisplayed()
        assertEquals(0, count("native-wake-get"))
        // One distributor: Automatic, it and Off.
        rule.onNodeWithTag("wake-choice").performClick()
        rule.onNodeWithTag("wake-choice-off").performClick()
        rule.waitForIdle()
        assertEquals(listOf("off"), picked)
    }

    @Test
    fun noPushServiceOffersOneAndNoChoice() {
        show(WakeState())
        rule.onNodeWithTag("native-wake-text", useUnmergedTree = true).assertTextContains("every 15 minutes (no push service", substring = true)
        rule.onNodeWithTag("native-wake-get").assertIsDisplayed()
        // Only Automatic and Off: nothing to choose.
        assertEquals(0, count("wake-choice"))
    }

    @Test
    fun registeringSaysSo() {
        show(WakeState(transport = "unifiedpush", distributor = ntfy, distributors = listOf(ntfy)))
        rule.onNodeWithTag("native-wake-text").assertTextContains("Setting up instant updates with ntfy", substring = true)
    }

    @Test
    fun registeringAndFailedSaySo() {
        show(WakeState(transport = "unifiedpush", distributor = ntfy, distributors = listOf(ntfy), error = "NETWORK"))
        rule.onNodeWithTag("native-wake-text").assertTextContains("ntfy couldn't set up instant updates (NETWORK)", substring = true)
    }

    @Test
    fun theSwitchOffShowsNoRow() {
        show(null)
        assertEquals(0, count("native-wake"))
        assertEquals(0, count("wake-choice"))
    }
}
