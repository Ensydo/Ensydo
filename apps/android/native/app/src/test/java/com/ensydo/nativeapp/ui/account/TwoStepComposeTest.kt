package com.ensydo.nativeapp.ui.account

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/** Settings › Account › Two-factor authentication: the row, and the bodies of its sheet. */
class TwoStepComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()

    private val on = TwoStepActions(
        shown = { taps += "shown" },
        setUp = { taps += "setUp" },
        confirm = { taps += "confirm:$it" },
        manage = { taps += "manage" },
        newCodes = { taps += "newCodes" },
        askTurnOff = { taps += "askTurnOff" },
        turnOff = { taps += "turnOff" },
        reauth = { taps += "reauth:$it" },
        close = { taps += "close" },
    )

    private fun row(state: TwoStepState) = rule.setContent { EnsydoTheme { Column { TwoStepRow(state, on) } } }

    // @feature:account.two-step
    @Test
    fun offOffersSetUp() {
        row(TwoStepState(info = TwoStepEnd.Info(false, null, 0)))
        rule.onNodeWithText("Authenticator app · Off").assertIsDisplayed()
        rule.onNodeWithTag("two-step-action").performClick()
        assertEquals(listOf("shown", "setUp"), taps)
    }

    // @feature:account.two-step
    @Test
    fun onSaysSinceWhenAndHowManyCodesAndOffersManage() {
        row(TwoStepState(info = TwoStepEnd.Info(true, 1_796_292_000_000, 1)))
        rule.onNodeWithText("Authenticator app · On").assertIsDisplayed()
        rule.onNodeWithText("1 backup code left", substring = true).assertIsDisplayed()
        // (The whole row is the button; TalkBack says what it does.)
        val row = rule.onNodeWithTag("two-step-action")
        assertEquals("Manage", row.fetchSemanticsNode().config[SemanticsActions.OnClick].label)
        row.performClick()
        assertEquals(listOf("shown", "manage"), taps)
    }

    // @feature:account.reauth
    @Test
    fun confirmItsYouSendsThePassword() {
        row(TwoStepState(info = TwoStepEnd.Info(false, null, 0), sheet = TwoStepSheet.Reauth, then = TwoStepAction.Start, error = "invalid_credentials"))
        rule.onNodeWithText("That's not your password.").assertIsDisplayed()
        rule.onNodeWithTag("reauth-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("reauth-password").performTextInput("secret pw")
        rule.onNodeWithTag("reauth-confirm").performClick()
        rule.onNodeWithTag("reauth-cancel").performClick()
        assertEquals(listOf("shown", "reauth:secret pw", "close"), taps)
    }

    // @feature:account.two-step
    @Test
    fun onWithoutADateSaysWhatItIs() {
        row(TwoStepState(info = TwoStepEnd.Info(true, null, 3)))
        rule.onNodeWithText("Authenticator app · On").assertIsDisplayed()
        rule.onNodeWithText("Since", substring = true).assertDoesNotExist()
    }

    // @feature:account.reauth
    @Test
    fun cancelledSaysNothingChanged() {
        row(TwoStepState(info = TwoStepEnd.Info(false, null, 0), error = "reauth_cancelled"))
        rule.onNodeWithTag("two-step-error", useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithText("Nothing was changed: confirm it's you to go on.").assertIsDisplayed()
    }

    // @feature:account.two-step
    @Test
    fun setUpShowsTheKeyAndTurnsOnWithSixDigits() {
        val setup = TwoStepEnd.Setup("JBSWY3DPEHPK3PXP", "JBSW Y3DP EHPK 3PXP", "otpauth://totp/x")
        row(TwoStepState(info = TwoStepEnd.Info(false, null, 0), sheet = TwoStepSheet.Setup, setup = setup))
        rule.onNodeWithTag("two-step-open-app").assertIsDisplayed()
        rule.onNodeWithText("JBSW Y3DP EHPK 3PXP").assertIsDisplayed()
        rule.onNodeWithTag("two-step-copy-key").performClick()
        rule.onNodeWithText("Copied").assertIsDisplayed()
        rule.onNodeWithTag("two-step-turn-on").assertIsNotEnabled()
        rule.onNodeWithTag("two-step-code").performTextInput("12a3456")
        rule.onNodeWithTag("two-step-turn-on").assertIsEnabled().performClick()
        assertEquals(listOf("shown", "confirm:123456"), taps)
    }

    // @feature:account.two-step
    @Test
    fun theBackupCodesAreShownToCopyAndKeep() {
        row(TwoStepState(info = TwoStepEnd.Info(true, null, 2), sheet = TwoStepSheet.Codes, codes = TwoStepEnd.Codes(listOf("aaaa-bbbb", "cccc-dddd"))))
        rule.onNodeWithText("aaaa-bbbb").assertIsDisplayed()
        rule.onNodeWithTag("two-step-copy-codes").performClick()
        rule.onNodeWithText("Copied").assertIsDisplayed()
        rule.onNodeWithTag("two-step-codes-done").performClick()
        assertEquals(listOf("shown", "close"), taps)
    }

    // @feature:account.two-step
    @Test
    fun manageThenTurnOff() {
        row(TwoStepState(info = TwoStepEnd.Info(true, null, 2), sheet = TwoStepSheet.Manage))
        rule.onNodeWithTag("two-step-new-codes").performClick()
        rule.onNodeWithTag("two-step-turn-off").performClick()
        assertEquals(listOf("shown", "newCodes", "askTurnOff"), taps)
    }

    // @feature:account.two-step
    @Test
    fun turningOffIsConfirmed() {
        row(TwoStepState(info = TwoStepEnd.Info(true, null, 2), sheet = TwoStepSheet.ConfirmOff))
        rule.onNodeWithText("Turn two-factor authentication off? Your password alone signs in again.").assertIsDisplayed()
        rule.onNodeWithTag("two-step-off-confirm").performClick()
        assertEquals(listOf("shown", "turnOff"), taps)
    }
}
