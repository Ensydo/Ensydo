package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.Forgot
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.Reset
import com.ensydo.nativeapp.ResetStep
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.account.LinkShown

/** A forgotten password: the sign-in's link, the forgot form, and the reset link's steps. */
class ResetComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()
    private val signedOut = UiState(phase = Phase.SignedOut)
    private val reset = Reset("https://app.ensydo.com", "tok", "ada@example.com")
    private val actions = ResetActions(
        onKey = { taps += "key:$it" },
        onSave = { p, c -> taps += "save:$p:$c" },
        onStep = { taps += "step:$it" },
        onRetry = { taps += "retry" },
    )

    // @feature:account.reset-recovery-key
    @Test
    fun onlyTheStepsWithAKeyStayOutOfScreenshots() {
        val secure = ResetStep.entries.filter { signedOut.copy(reset = reset.copy(step = it)).showsSignInKey }
        assertEquals(listOf(ResetStep.Key), secure)
        assertTrue(signedOut.copy(linkShown = LinkShown()).showsSignInKey)
        assertFalse(signedOut.showsSignInKey)
    }

    // @feature:account.forgot-password
    @Test
    fun forgotPasswordAsksTheTypedServerForTheTypedAddress() {
        rule.setContent { EnsydoTheme { Column { SignInBody(signedOut, onForgot = { s, e -> taps += "forgot:$s:$e" }) { _, _, _ -> } } } }
        rule.onNodeWithTag("signin-email").performTextInput("ada@example.com")
        rule.onNodeWithTag("login-forgot").assertTextContains("Forgot password?").assertHeightIsAtLeast(44.dp).performClick()
        assertEquals(listOf("forgot:https://app.ensydo.com:ada@example.com"), taps)
    }

    // @feature:account.forgot-password
    @Test
    fun aServerWithoutMailSaysToAskItsAdmin() {
        rule.setContent { EnsydoTheme { Column { SignInBody(signedOut.copy(forgotAdmin = true)) { _, _, _ -> } } } }
        rule.onNodeWithTag("forgot-admin").assertTextContains("Ask your server's admin to reset it.")
    }

    // @feature:account.forgot-password
    @Test
    fun theFormSendsTheLinkAndThenSaysToCheckTheMail() {
        rule.setContent {
            EnsydoTheme { Column { ForgotBody(signedOut.copy(forgot = Forgot("https://s", "ada@example.com")), onSend = { taps += "send:$it" }, onBack = { taps += "back" }) } }
        }
        rule.onNodeWithTag("forgot-warning").assertIsDisplayed()
        rule.onNodeWithTag("forgot-email").assertTextContains("ada@example.com")
        rule.onNodeWithTag("forgot-submit").performClick()
        rule.onNodeWithTag("forgot-back").performClick()
        assertEquals(listOf("send:ada@example.com", "back"), taps)
    }

    // @feature:account.forgot-password
    @Test
    fun checkYourEmailNamesTheAddress() {
        rule.setContent {
            EnsydoTheme { Column { ForgotSentBody(signedOut.copy(forgot = Forgot("https://s", sentTo = "ada@example.com")), onAgain = { taps += "again" }, onBack = { taps += "back" }) } }
        }
        rule.onNodeWithTag("forgot-sent").assertTextContains("If there's an account for ada@example.com", substring = true)
        rule.onNodeWithTag("forgot-again").performClick()
        rule.onNodeWithTag("forgot-sent-back").performClick()
        assertEquals(listOf("again", "back"), taps)
    }

    // @feature:account.forgot-password
    @Test
    fun sendingAgainWaitsAMinute() {
        rule.setContent {
            EnsydoTheme { Column { ForgotSentBody(signedOut.copy(forgot = Forgot("https://s", sentTo = "a@b.c", resendIn = 59)), onAgain = { taps += "again" }, onBack = {}) } }
        }
        rule.onNodeWithTag("forgot-resend").assertTextContains("Didn't get it? You can send it again in 0:59")
        assertTrue(rule.onAllNodes(hasTestTag("forgot-again")).fetchSemanticsNodes().isEmpty())
        assertTrue(taps.isEmpty())
    }

    // @feature:account.forgot-password
    @Test
    fun theCodeFieldTakesABackupCodeInstead() {
        rule.setContent {
            EnsydoTheme { Column { ResetBody(signedOut.copy(reset = reset.copy(step = ResetStep.Password, twoStep = true), signInError = "wrong_code"), actions) } }
        }
        rule.onNodeWithText("That code doesn't match. Try the newest one.").assertIsDisplayed()
        rule.onNodeWithTag("reset-code-switch").assertTextContains("Lost your phone? Use a backup code").performClick()
        rule.onNodeWithText("Backup code").assertIsDisplayed()
        rule.onNodeWithText("That backup code doesn't work: it's wrong or used already.").assertIsDisplayed()
        rule.onNodeWithTag("reset-code-switch").assertTextContains("Use the authenticator app")
    }

    // @feature:account.forgot-password
    @Test
    fun aShortPasswordSaysTheMinimum() {
        rule.setContent { EnsydoTheme { Column { ResetBody(signedOut.copy(reset = reset.copy(step = ResetStep.Password), signInError = "password_too_short"), actions) } } }
        rule.onNodeWithTag("signin-error").assertTextContains("At least 8 characters", substring = true)
    }

    // @feature:account.reset-recovery-key
    @Test
    fun theKeyStepChecksTheKeyOrStartsOver() {
        rule.setContent { EnsydoTheme { Column { ResetBody(signedOut.copy(reset = reset.copy(step = ResetStep.Key), signInError = "malformed_recovery_key"), actions) } } }
        rule.onNodeWithText("A recovery key has 32 letters and digits.").assertIsDisplayed()
        rule.onNodeWithTag("reset-key").performTextInput("K7QM")
        rule.onNodeWithTag("reset-key-submit").performClick()
        rule.onNodeWithTag("reset-no-key").performClick()
        assertEquals(listOf("key:K7QM", "step:StartOver"), taps)
    }

    // @feature:account.forgot-password
    // @feature:account.start-over
    @Test
    @Config(qualifiers = "w412dp-h915dp")
    fun startingOverNeedsTheBoxTicked() {
        rule.setContent { EnsydoTheme { Column { ResetBody(signedOut.copy(reset = reset.copy(step = ResetStep.StartOver)), actions) } } }
        rule.onNodeWithTag("reset-password").performTextInput("new password")
        rule.onNodeWithTag("reset-submit").performClick()
        assertTrue(taps.isEmpty())
        rule.onNodeWithTag("reset-understood").performClick()
        rule.onNodeWithTag("reset-submit").assertTextContains("Delete my data and start over").performClick()
        rule.onNodeWithTag("reset-found-key").performClick()
        assertEquals(listOf("save:new password:null", "step:Key"), taps)
    }

    // @feature:account.forgot-password
    @Test
    fun theNewPasswordTakesTheCodeWhenTwoStepIsOn() {
        rule.setContent { EnsydoTheme { Column { ResetBody(signedOut.copy(reset = reset.copy(step = ResetStep.Password, twoStep = true)), actions) } } }
        rule.onNodeWithTag("reset-password").performTextInput("new password")
        rule.onNodeWithTag("reset-code").performTextInput("123456")
        rule.onNodeWithTag("reset-submit").performClick()
        assertEquals(listOf("save:new password:123456"), taps)
    }

    // @feature:account.forgot-password
    @Test
    fun anAccountWithoutTwoStepHasNoCodeField() {
        rule.setContent { EnsydoTheme { Column { ResetBody(signedOut.copy(reset = reset.copy(step = ResetStep.Password)), actions) } } }
        assertTrue(rule.onAllNodes(hasTestTag("reset-code")).fetchSemanticsNodes().isEmpty())
        rule.onNodeWithTag("reset-password").performTextInput("new password")
        rule.onNodeWithTag("reset-submit").performClick()
        assertEquals(listOf("save:new password:null"), taps)
    }

    // @feature:account.forgot-password
    @Test
    fun aResetLinkWhileSignedInSaysToLogOutFirst() {
        rule.setContent { EnsydoTheme { JoinSignedInDialog(onDone = { taps += "done" }, text = com.ensydo.nativeapp.R.string.reset_signed_in, tag = "reset-signed-in") } }
        rule.onNodeWithText("This app is signed in already. Log out first to reset the password.").assertIsDisplayed()
        rule.onNodeWithTag("reset-signed-in-done").performClick()
        rule.waitForIdle()
        assertEquals(listOf("done"), taps)
    }
}
