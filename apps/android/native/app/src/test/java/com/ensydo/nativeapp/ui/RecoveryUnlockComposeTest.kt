package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.RecoverAsk
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test

/** A sign-in whose password doesn't open the data: the recovery key's step. */
class RecoveryUnlockComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()
    private val state = UiState(phase = Phase.SignedOut)

    private fun show(state: UiState, ask: RecoverAsk) = rule.setContent {
        EnsydoTheme { Column { RecoveryUnlockBody(state, ask, onUnlock = { taps += "unlock:$it" }, onBack = { taps += "back" }) } }
    }

    // @feature:account.unlock-recovery-key
    @Test
    fun afterAnAdminResetTheRecoveryKeyUnlocksAndSaves() {
        show(state, RecoverAsk(passphrase = false))
        rule.onNodeWithTag("recover-note").assertTextContains("Your password was reset.")
        rule.onNodeWithTag("recover-submit").assertIsNotEnabled()
        rule.onNodeWithTag("recover-key").performTextInput("ABCD-EFGH")
        rule.onNodeWithTag("recover-submit").assertTextContains("Unlock and save").performClick()
        rule.onNodeWithTag("recover-back").performClick()
        assertEquals(listOf("unlock:ABCD-EFGH", "back"), taps)
    }

    // @feature:account.unlock-recovery-key
    @Test
    fun aPassphraseFromBeforeSaysSo() {
        show(state, RecoverAsk(passphrase = true))
        rule.onNodeWithTag("recover-note").assertTextContains("Your data is still locked with a passphrase from before.")
    }

    // @feature:account.unlock-recovery-key
    @Test
    fun aWrongKeyIsSaidInTheWebsWords() {
        show(state.copy(signInError = "wrong_recovery_key"), RecoverAsk(passphrase = false))
        rule.onNodeWithTag("signin-error").assertTextContains("That recovery key doesn't match. Check it and try again.")
    }

    // @feature:account.unlock-recovery-key
    @Test
    fun whileUnlockingNothingIsSentTwice() {
        show(state.copy(signingIn = true), RecoverAsk(passphrase = false))
        rule.onNodeWithTag("recover-submit").assertTextContains("Unlocking…").assertIsNotEnabled()
    }
}
