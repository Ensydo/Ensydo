package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.SignInBody
import org.junit.Assert.assertEquals
import org.junit.Test

/** Passkeys: the log-in's other ways, and Settings › Account › Passkeys. */
class PasskeysComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()

    private val on = PasskeysActions(
        shown = { taps += "shown" },
        add = { taps += "add" },
        enableUnlock = { taps += "unlock:${it.id}" },
        askRemove = { taps += "askRemove:${it.id}" },
        remove = { taps += "remove" },
        cancelRemove = { taps += "cancelRemove" },
        reauthPassword = { taps += "reauth:$it" },
        reauthPasskey = { taps += "reauthPasskey" },
        closeReauth = { taps += "closeReauth" },
    )

    private val google = PasskeyRow("cred-1", "Google Password Manager", false, Ago(2, Ago.Unit.Day), false, null)
    private val generic = PasskeyRow("cred-2", null, true, Ago(40, Ago.Unit.Day), true, Ago(3, Ago.Unit.Hour))

    private fun group(state: PasskeysState) = rule.setContent { EnsydoTheme { Column { PasskeysGroup(state, on) } } }

    // @feature:account.login-passkey
    // @feature:account.unlock-passkey
    @Test
    fun theOtherWaysOfferAPasskeyForTheServerUsed() {
        var asked: String? = null
        rule.setContent { EnsydoTheme { Column { SheetForm { SignInBody(UiState(), onPasskey = { asked = it }) { _, _, _ -> } } } } }
        rule.onNodeWithTag("signin-more").performScrollTo().performClick()
        rule.onNodeWithText("Passkey").performScrollTo().assertIsDisplayed()
        rule.onNodeWithTag("signin-passkey").performScrollTo().assertHeightIsAtLeast(48.dp).performClick()
        assertEquals("https://app.ensydo.com", asked)
    }

    // @feature:account.login-passkey
    @Test
    fun aPasskeyThatCantUnlockSaysToUseThePassword() {
        rule.setContent { EnsydoTheme { Column { SignInBody(UiState(signInError = "passkey_cant_unlock"), onPasskey = {}) { _, _, _ -> } } } }
        rule.onNodeWithText("That passkey can't unlock. Use your password.").assertIsDisplayed()
    }

    // @feature:account.passkeys
    @Test
    fun listsEachPasskeyWithWhatItDoes() {
        group(PasskeysState(rows = listOf(google, generic)))
        rule.onNodeWithText("Google Password Manager").assertIsDisplayed()
        rule.onNodeWithText("Passkey").assertIsDisplayed()
        rule.onNodeWithText("Signs in only").assertIsDisplayed()
        rule.onNodeWithText("Signs in and unlocks").assertIsDisplayed()
        rule.onNodeWithText("not used yet", substring = true).assertIsDisplayed()
        // Only the one that can't unlock offers it.
        assertEquals(1, rule.onAllNodesWithTag("passkey-enable-unlock").fetchSemanticsNodes().size)
        rule.onNodeWithTag("passkey-enable-unlock").performClick()
        rule.onAllNodesWithTag("passkey-remove")[1].performClick()
        rule.onNodeWithTag("passkeys-add").performClick()
        assertEquals(listOf("shown", "unlock:cred-1", "askRemove:cred-2", "add"), taps)
    }

    // @feature:account.passkeys
    @Test
    fun noneYetAndWaitingForThePasskey() {
        group(PasskeysState(rows = emptyList(), busy = PasskeyAction.Add))
        rule.onNodeWithText("No passkeys yet.").assertIsDisplayed()
        rule.onNodeWithText("Waiting for your passkey…").assertIsDisplayed()
    }

    // @feature:account.passkeys
    @Test
    fun removingAsksFirstNamingWhereToDeleteIt() {
        group(PasskeysState(rows = listOf(google), removing = google))
        rule.onNodeWithText("Remove this passkey?").assertIsDisplayed()
        rule.onNodeWithText("Also delete it in Google Password Manager", substring = true).assertIsDisplayed()
        rule.onNodeWithTag("passkey-remove-yes").performClick()
        assertEquals(listOf("shown", "remove"), taps)
    }

    // @feature:account.passkeys
    @Test
    fun saysWhatAChangeDidOrWhyItFailed() {
        group(PasskeysState(rows = emptyList(), notice = PasskeyNotice.AddedSignInOnly, error = "exists"))
        rule.onNodeWithTag("passkeys-notice").assertIsDisplayed()
        rule.onNodeWithText("This password manager or key already has a passkey for your account.").assertIsDisplayed()
    }

    // @feature:account.reauth
    @Test
    fun confirmItsYouOffersAPasskey() {
        group(PasskeysState(rows = emptyList(), reauth = true))
        rule.onNodeWithTag("reauth-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("reauth-passkey").performClick()
        rule.onNodeWithTag("reauth-cancel").performClick()
        assertEquals(listOf("shown", "reauthPasskey", "closeReauth"), taps)
    }

    // Two-step's "Confirm it's you" while a check is on the core: neither button starts another.
    // @feature:account.reauth
    @Test
    fun aCheckOnTheCoreHoldsBothButtons() {
        rule.setContent {
            EnsydoTheme {
                Column {
                    ReauthBody(
                        TwoStepState(busy = true),
                        TwoStepActions(passkey = { busy -> ReauthPasskeyButton(busy) { taps += "reauthPasskey" } }),
                    )
                }
            }
        }
        rule.onNodeWithTag("reauth-passkey").assertIsNotEnabled()
        rule.onNodeWithTag("reauth-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("reauth-passkey").performClick()
        assertEquals(emptyList<String>(), taps)
    }
}
