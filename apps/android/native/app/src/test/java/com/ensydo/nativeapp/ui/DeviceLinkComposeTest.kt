package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.RecoverAsk
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.account.DeviceLinkActions
import com.ensydo.nativeapp.ui.account.DeviceLinkAskDialog
import com.ensydo.nativeapp.ui.account.DeviceLinkBody
import com.ensydo.nativeapp.ui.account.DeviceLinkAsk
import com.ensydo.nativeapp.ui.account.LinkPhase
import com.ensydo.nativeapp.ui.account.LinkResult
import com.ensydo.nativeapp.ui.account.LinkShown
import com.ensydo.nativeapp.ui.account.Qr
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** Unlocking with another device: this phone's link and QR code, and the ask on the unlocked one. */
class DeviceLinkComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()
    private val actions = DeviceLinkActions(onNew = { taps += "new" }, onBack = { taps += "back" })
    private val qr = Qr(21, BooleanArray(21 * 21) { it % 3 == 0 })

    // @feature:account.unlock-other-device
    @Test
    fun theRecoveryKeyStepOffersAnotherDevice() {
        rule.setContent {
            EnsydoTheme { Column { RecoveryUnlockBody(UiState(phase = Phase.SignedOut), RecoverAsk(false), {}, {}, onOtherDevice = { taps += "device" }) } }
        }
        rule.onNodeWithTag("unlock-device").assertTextContains("Unlock with another device").performClick()
        assertEquals(listOf("device"), taps)
    }

    // @feature:account.unlock-other-device
    @Test
    fun waitingShowsTheCodeAndItsLink() {
        rule.setContent { EnsydoTheme { Column { DeviceLinkBody(LinkShown(LinkPhase.Waiting, "https://s/link#a.b.c", qr), actions) } } }
        rule.onNodeWithTag("device-link-qr").assertIsDisplayed()
        rule.onNodeWithTag("device-link-waiting").assertTextContains("Waiting for the other device…")
        rule.onNodeWithTag("device-link-copy").assertTextContains("Copy link").performClick()
        rule.onNodeWithTag("device-link-copy").assertTextContains("Link copied")
        rule.onNodeWithTag("device-link-back").performClick()
        assertEquals(listOf("back"), taps)
    }

    // @feature:account.unlock-other-device
    @Test
    fun anExpiredCodeOffersANewOne() {
        rule.setContent { EnsydoTheme { Column { DeviceLinkBody(LinkShown(LinkPhase.Expired), actions) } } }
        rule.onNodeWithTag("device-link-status").assertTextContains("The code expired. Show a new one?")
        rule.onNodeWithTag("device-link-new").performClick()
        assertEquals(listOf("new"), taps)
    }

    // @feature:account.unlock-other-device
    @Test
    fun aKeyFromElsewhereIsRefused() {
        rule.setContent { EnsydoTheme { Column { DeviceLinkBody(LinkShown(LinkPhase.Wrong), actions) } } }
        rule.onNodeWithTag("device-link-status").assertTextContains("That didn't come from this account's other device.")
    }

    // @feature:account.unlock-other-device
    @Test
    fun theUnlockedPhoneAsksFirstThenSaysHowItWent() {
        var ask by mutableStateOf(DeviceLinkAsk("https://app.ensydo.com", "id", "hash", "secret"))
        rule.setContent { EnsydoTheme { DeviceLinkAskDialog(ask, onApprove = { taps += "ok" }, onDone = { taps += "done" }) } }
        rule.onNodeWithTag("device-link-text").assertTextContains("it gets full access to your data", substring = true)
        rule.onNodeWithTag("device-link-ok").assertTextContains("Unlock it").performClick()
        ask = ask.copy(busy = true)
        rule.onNodeWithTag("device-link-ok").assertIsNotEnabled()
        ask = ask.copy(busy = false, result = LinkResult.Gone)
        rule.onNodeWithTag("device-link-text").assertTextContains("That code has expired or was used.", substring = true)
        rule.onNodeWithTag("device-link-done").performClick()
        assertEquals(listOf("ok", "done"), taps)
    }

    // @feature:account.unlock-other-device
    @Test
    fun aLockedPhoneSaysToUnlockFirst() {
        rule.setContent { EnsydoTheme { DeviceLinkAskDialog(DeviceLinkAsk("https://app.ensydo.com", "id", "hash", null, result = LinkResult.Locked), {}, {}) } }
        rule.onNodeWithTag("device-link-text").assertTextContains("Unlock Ensydo on this device first", substring = true)
    }

    @Test
    fun theSecretStaysOutOfLogs() {
        assertFalse(DeviceLinkAsk("https://app.ensydo.com", "id", "hash", "s3cret").toString().contains("s3cret"))
        assertFalse(LinkShown(LinkPhase.Waiting, "https://s/link#a.b.s3cret").toString().contains("s3cret"))
    }
}
