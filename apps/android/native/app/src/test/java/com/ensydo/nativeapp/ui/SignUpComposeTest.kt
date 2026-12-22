package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test

/** Creating an account: the sheet's mode, the emailed code's step and the recovery key. */
class SignUpComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()
    private val signedOut = UiState(phase = Phase.SignedOut)

    // @feature:account.sign-up
    @Test
    fun createAccountModeAsksTheServerAndSignsUp() {
        rule.setContent {
            EnsydoTheme {
                Column {
                    SignInBody(
                        signedOut.copy(signingUp = true),
                        onSubmit = { _, _, _ -> taps += "signIn" },
                        onSignUp = { s, e, p -> taps += "signUp:$s:$e:$p" },
                        onMode = { up, s -> taps += "mode:$up:$s" },
                    )
                }
            }
        }
        rule.onNodeWithTag("signup-password-hint").assertIsDisplayed()
        rule.onNodeWithTag("signin-email").performTextInput("a@example.com")
        rule.onNodeWithTag("signin-password").performTextInput("correct horse")
        rule.onNodeWithTag("signup-submit").performClick()
        rule.onNodeWithTag("signin-mode").performClick()
        assertEquals(
            listOf("signUp:https://app.ensydo.com:a@example.com:correct horse", "mode:false:https://app.ensydo.com"),
            taps,
        )
    }

    // @feature:account.sign-up
    @Test
    fun signInOffersCreatingAnAccount() {
        rule.setContent {
            EnsydoTheme { Column { SignInBody(signedOut, onMode = { up, _ -> taps += "mode:$up" }) { _, _, _ -> } } }
        }
        rule.onNodeWithTag("signin-mode").performClick()
        assertEquals(listOf("mode:true"), taps)
    }

    // @feature:account.sign-up
    @Test
    fun inviteOnlyServerSaysSo() {
        rule.setContent { EnsydoTheme { Column { SignInBody(signedOut.copy(signInError = "invite_only")) { _, _, _ -> } } } }
        rule.onNodeWithText("New accounts need an invitation").assertIsDisplayed()
        // How the server is, not a mistake: no error in red.
        rule.onNodeWithTag("signin-error").assertDoesNotExist()
    }

    // @feature:account.sign-up
    @Test
    fun theCodeStepSubmitsResendsAndGoesBack() {
        val state = signedOut.copy(signingUp = true, signUpCodeTo = "a@example.com", signInError = "wrong_code")
        rule.setContent {
            EnsydoTheme {
                Column { SignUpCodeBody(state, onSubmit = { taps += "code:$it" }, onResend = { taps += "resend" }, onBack = { taps += "back" }) }
            }
        }
        rule.onNodeWithText("That code doesn't match. Check the newest email from Ensydo.").assertIsDisplayed()
        rule.onNodeWithTag("signup-code").performTextInput("123456")
        rule.onNodeWithTag("signup-code-submit").performClick()
        rule.onNodeWithTag("signup-code-again").performClick()
        rule.onNodeWithTag("signup-code-back").performClick()
        assertEquals(listOf("code:123456", "resend", "back"), taps)
    }

    // @feature:account.sign-up
    @Test
    fun theRecoveryKeyShowsOnceUntilSaved() {
        val key = RecoveryKey("ABCD-EFGH-IJKL-MNOP")
        rule.setContent { EnsydoTheme { Column { RecoveryKeyBody(key, "a@example.com", onDone = { taps += "done" }) } } }
        rule.onNodeWithText("ABCD-EFGH-IJKL-MNOP").assertIsDisplayed()
        rule.onNodeWithTag("rk-copy").performClick()
        rule.onNodeWithText("Copied").assertIsDisplayed()
        rule.onNodeWithTag("rk-next").performClick()
        assertEquals(listOf("done"), taps)
        assertEquals("RecoveryKey", key.toString())
    }
}
