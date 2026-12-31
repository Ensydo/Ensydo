package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.RealCore
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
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
                Column { SheetForm {
                    SignInBody(
                        signedOut.copy(signingUp = true),
                        onSubmit = { _, _, _ -> taps += "signIn" },
                        onSignUp = { s, e, p -> taps += "signUp:$s:$e:$p" },
                        onMode = { up, s -> taps += "mode:$up:$s" },
                    )
                } }
            }
        }
        rule.onNodeWithTag("signup-password-hint").performScrollTo().assertIsDisplayed()
        rule.onNodeWithTag("signin-email").performTextInput("a@example.com")
        rule.onNodeWithTag("signin-password").performTextInput("correct horse")
        rule.onNodeWithTag("signup-submit").performScrollTo().performClick()
        rule.onNodeWithTag("signin-mode").performScrollTo().performClick()
        assertEquals(
            listOf("signUp:https://app.ensydo.com:a@example.com:correct horse", "mode:false:https://app.ensydo.com"),
            taps,
        )
    }

    // @feature:account.sign-up
    @Test
    fun signInOffersCreatingAnAccount() {
        rule.setContent {
            EnsydoTheme { Column { SheetForm { SignInBody(signedOut, onMode = { up, _ -> taps += "mode:$up" }) { _, _, _ -> } } } }
        }
        rule.onNodeWithTag("signin-mode").performScrollTo().performClick()
        assertEquals(listOf("mode:true"), taps)
    }

    // @feature:account.sign-up
    @Test
    fun inviteOnlyServerSaysSo() {
        rule.setContent { EnsydoTheme { Column { SignInBody(signedOut.copy(signInError = "invite_only")) { _, _, _ -> } } } }
        rule.onNodeWithText("New accounts need an invitation.").assertIsDisplayed()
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
        // The sixth digit sends it: no button for it.
        rule.onNodeWithTag("signup-code").performTextInput("123456")
        rule.onNodeWithTag("signup-code-submit").assertDoesNotExist()
        rule.onNodeWithTag("signup-code-again").performClick()
        rule.onNodeWithTag("signup-code-back").performClick()
        assertEquals(listOf("code:123456", "resend", "back"), taps)
    }

    /** With a new code on its way the old digits go, or the new ones would find no room. */
    // @feature:account.sign-up
    @Test
    fun aNewCodeIsTypedIntoEmptyBoxes() {
        var state by mutableStateOf(signedOut.copy(signingUp = true, signUpCodeTo = "a@example.com"))
        rule.setContent {
            EnsydoTheme { Column { SignUpCodeBody(state, onSubmit = { taps += "code:$it" }, onResend = { taps += "resend" }, onBack = {}) } }
        }
        rule.onNodeWithTag("signup-code").performTextInput("123456")
        state = state.copy(signInError = "unreachable")
        rule.onNodeWithTag("signup-code-submit").assertExists()
        rule.onNodeWithTag("signup-code-again").performClick()
        state = state.copy(signInError = null)
        rule.onNodeWithTag("signup-code").performTextInput("654321")
        assertEquals(listOf("code:123456", "resend", "code:654321"), taps)
    }

    // @feature:account.sign-up
    // @feature:backup.recovery-key
    @Test
    fun theRecoveryKeyShowsOnceUntilTypedInAgain() {
        val key = RecoveryKey("ABCD-EFGH-IJKL-MNOP")
        // The core's comparison stands in as plain equality here (the real one: below).
        rule.setContent { EnsydoTheme { Column { RecoveryKeyBody(key, "a@example.com", same = { typed, k -> typed == k.value }, onDone = { taps += "done" }) } } }
        rule.onNodeWithText("ABCD-EFGH-IJKL-MNOP").assertIsDisplayed()
        rule.onNodeWithTag("rk-copy").performClick()
        rule.onNodeWithText("Copied").assertIsDisplayed()
        rule.onNodeWithTag("rk-next").performClick()
        // "I saved it" doesn't finish: the key goes out of sight and is typed in again.
        assertEquals(emptyList<String>(), taps)
        rule.onNodeWithTag("rk-key").assertDoesNotExist()
        rule.onNodeWithTag("rk-save").assertIsNotEnabled()
        rule.onNodeWithTag("rk-confirm").performTextInput("ABCD-EFGH-IJKL-MNOX")
        rule.onNodeWithTag("rk-save").performClick()
        rule.onNodeWithTag("rk-confirm-error").assertTextEquals("That's not the same key. Check it and try again.")
        assertEquals(emptyList<String>(), taps)
        // Show the key again: back to it; "I saved it" starts the typing anew.
        rule.onNodeWithTag("rk-show-again").performClick()
        rule.onNodeWithText("ABCD-EFGH-IJKL-MNOP").assertIsDisplayed()
        rule.onNodeWithTag("rk-next").performClick()
        rule.onNodeWithTag("rk-confirm-error").assertDoesNotExist()
        rule.onNodeWithTag("rk-confirm").performTextInput("ABCD-EFGH-IJKL-MNOP")
        rule.onNodeWithTag("rk-save").performClick()
        assertEquals(listOf("done"), taps)
        assertEquals("RecoveryKey", key.toString())
    }

    // @feature:account.sign-up
    // @feature:backup.recovery-key
    @Test
    fun theRealCoreTakesTheKeyHoweverItWasTyped() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val key = RecoveryKey("K7QM-2P4D-9XHV-RT3B-WC8N-JF5A-6EZG-YS1K")
        rule.setContent { EnsydoTheme { Column { RecoveryKeyBody(key, "a@example.com", onDone = { taps += "done" }) } } }
        rule.onNodeWithTag("rk-next").performClick()
        // Another key, well formed, isn't it.
        rule.onNodeWithTag("rk-confirm").performTextInput("K7QM-2P4D-9XHV-RT3B-WC8N-JF5A-6EZG-YS1M")
        rule.onNodeWithTag("rk-save").performClick()
        rule.onNodeWithTag("rk-confirm-error").assertIsDisplayed()
        assertEquals(emptyList<String>(), taps)
        // Lower case, spaces for dashes, an i for a 1: the same key.
        rule.onNodeWithTag("rk-confirm").performTextReplacement("k7qm 2p4d 9xhv rt3b wc8n jf5a 6ezg ysik")
        rule.onNodeWithTag("rk-confirm-error").assertDoesNotExist()
        rule.onNodeWithTag("rk-save").performClick()
        assertEquals(listOf("done"), taps)
    }
}
