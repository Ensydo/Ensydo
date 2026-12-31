package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.Join
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.BrowserBody
import com.ensydo.nativeapp.ui.SignInBody
import com.ensydo.nativeapp.ui.SignInFields
import com.ensydo.nativeapp.ui.rememberSignInFields
import com.ensydo.nativeapp.ui.UndoHost
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Logging in through the browser this phone is signed in with (account.app-handoff). */
class BrowserSignInComposeTest : NotesComposeTest() {
    // @feature:account.app-handoff
    @Test
    fun installedFromASignedInBrowserItComesFirstForThatServer() {
        var asked: String? = null
        rule.setContent { EnsydoTheme { Column { SignInBody(UiState(fromBrowser = "https://tasks.example"), onBrowser = { asked = it }) { _, _, _ -> } } } }
        val email = rule.onNodeWithTag("signin-email").getUnclippedBoundsInRoot()
        val browser = rule.onNodeWithTag("signin-browser").getUnclippedBoundsInRoot()
        assertTrue("above the email", browser.bottom <= email.top)
        rule.onNodeWithTag("signin-browser").performClick()
        assertEquals("https://tasks.example", asked)
    }

    // @feature:account.app-handoff
    @Test
    fun aServerTypedOverItStaysWhenTheActivityIsMadeAnew() {
        var asked: String? = null
        val restore = StateRestorationTester(rule)
        lateinit var fields: SignInFields
        restore.setContent {
            val state = UiState(fromBrowser = "https://tasks.example")
            fields = rememberSignInFields(state)
            EnsydoTheme { SignInBody(state, fields = fields, onBrowser = { asked = it }) { _, _, _ -> } }
        }
        rule.runOnIdle { fields.server = "https://typed.example" }
        restore.emulateSavedInstanceStateRestore()
        rule.onNodeWithTag("signin-browser").performClick()
        assertEquals("https://typed.example", asked)
    }

    // @feature:account.sign-up-invite-only
    @Test
    fun anInvitationOpenedAfterItSignsUpOnItsOwnServer() {
        var server: String? = null
        val state = mutableStateOf(UiState(fromBrowser = "https://tasks.example"))
        rule.setContent { EnsydoTheme { Column { SignInBody(state.value, onSignUp = { s, _, _ -> server = s }, onBrowser = {}) { _, _, _ -> } } } }
        state.value = UiState(join = Join("https://invited.example", "t"), signingUp = true)
        rule.onNodeWithTag("signin-email").performTextReplacement("ada@example.test")
        rule.onNodeWithTag("signin-password").performTextReplacement("correct horse battery")
        rule.onNodeWithTag("signup-submit").performClick()
        assertEquals("https://invited.example", server)
    }

    // @feature:account.app-handoff
    @Test
    fun theOtherWaysOfferTheBrowserForTheServerUsed() {
        var asked: String? = null
        rule.setContent { EnsydoTheme { Column { SheetForm { SignInBody(UiState(), onBrowser = { asked = it }) { _, _, _ -> } } } } }
        rule.onNodeWithTag("signin-browser").assertDoesNotExist()
        rule.onNodeWithTag("signin-more").performScrollTo().performClick()
        rule.onNodeWithText("Logged in on this phone's browser? One tap there.").performScrollTo().assertIsDisplayed()
        rule.onNodeWithTag("signin-browser").performScrollTo().assertHeightIsAtLeast(48.dp).performClick()
        assertEquals("https://app.ensydo.com", asked)
    }

    // @feature:account.app-handoff
    @Test
    fun itWaitsWhileASignInRuns() {
        rule.setContent { EnsydoTheme { Column { SignInBody(UiState(signingIn = true, fromBrowser = "https://tasks.example"), onBrowser = {}) { _, _, _ -> } } } }
        rule.onNodeWithTag("signin-browser").assertIsNotEnabled()
        rule.onNodeWithTag("signin-more").assertIsNotEnabled()
    }

    // @feature:account.app-handoff
    @Test
    fun withoutTheKeyItSaysToLogInAnotherWay() {
        rule.setContent { EnsydoTheme { Column { SignInBody(UiState(signInError = "handoff_no_key"), onBrowser = {}) { _, _, _ -> } } } }
        rule.onNodeWithText("The browser didn't hand over the key to your data. Log in with your password or a passkey instead.").assertIsDisplayed()
    }

    // @feature:account.app-handoff
    @Test
    fun creatingAnAccountDoesntOfferIt() {
        rule.setContent { EnsydoTheme { Column { SignInBody(UiState(signingUp = true), onBrowser = {}) { _, _, _ -> } } } }
        rule.onNodeWithTag("signin-browser").assertDoesNotExist()
        rule.onNodeWithTag("signin-more").assertDoesNotExist()
    }

    /** While the browser is asked, its page says what to do there, and opens it again. */
    // @feature:account.app-handoff
    @Test
    fun itsPageOpensTheBrowserAgainAndSaysWhatWentWrong() {
        val taps = mutableListOf<String>()
        var state by mutableStateOf(UiState(browserAsked = true))
        rule.setContent { EnsydoTheme { BrowserBody(state, onAgain = { taps += "again" }, onBack = { taps += "back" }) } }
        rule.onNodeWithTag("signin-browser-again").performClick()
        rule.onNodeWithTag("page-back").performClick()
        assertEquals(listOf("again", "back"), taps)
        state = state.copy(signInError = "handoff_expired")
        rule.onNodeWithText("That sign-in expired. Try again.").assertIsDisplayed()
        state = state.copy(signInError = null, signingIn = true)
        rule.onNodeWithTag("signin-browser-again").assertIsNotEnabled()
    }

    // @feature:account.app-handoff
    @Test
    fun aRedirectWithNoSignInWaitingSaysItExpired() {
        rule.setContent { EnsydoTheme { Column { SignInBody(UiState(signInError = "handoff_expired"), onBrowser = {}) { _, _, _ -> } } } }
        rule.onNodeWithText("That sign-in expired. Try again.").assertIsDisplayed()
    }

    // @feature:account.app-handoff
    @Test
    fun signedInFromTheBrowserItSaysAsWhom() {
        val t = UndoToast(undo = 0, kind = "signedInAs", count = 0, call = "account", name = "ada@example.test", note = true)
        rule.setContent { EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, onUndo = {}, onGone = {}) } } }
        rule.onNodeWithText("Signed in as ada@example.test").assertExists()
    }

    // @feature:account.login-two-step
    @Test
    fun aBackupCodeUsedSaysHowManyAreLeft() {
        val t = UndoToast(undo = 0, kind = "backupLeft", count = 1, call = "account", note = true)
        rule.setContent { EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, onUndo = {}, onGone = {}) } } }
        rule.onNodeWithText("Signed in with a backup code: 1 left. Make new ones in Settings › Privacy & security.").assertExists()
    }

    // @feature:account.app-handoff
    @Test
    fun signedInAlreadyAStaleRedirectIsANote() {
        val t = UndoToast(undo = 0, kind = "handoffExpired", count = 0, call = "account", note = true)
        rule.setContent { EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, onUndo = {}, onGone = {}) } } }
        rule.onNodeWithText("That sign-in expired. Try again.").assertExists()
    }
}
