package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.ensydo.nativeapp.Forgot
import com.ensydo.nativeapp.Join
import com.ensydo.nativeapp.RecoverAsk
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.Reset
import com.ensydo.nativeapp.ResetStep
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.HttpResponse
import com.ensydo.nativeapp.core.LocalCounts
import com.ensydo.nativeapp.core.LocalTasksAsk
import com.ensydo.nativeapp.core.PlainHttpRefused
import com.ensydo.nativeapp.core.ServerFound
import com.ensydo.nativeapp.core.lookForServer
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.account.LinkPhase
import com.ensydo.nativeapp.ui.account.LinkShown
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Which pages signing in shows, one over the other, and the ones for the browser and another server. */
class SignInPagesTest : NotesComposeTest() {
    private val out = UiState()
    private val start = SignInPage.Start
    private val logIn = SignInPage.LogIn

    private fun pages(state: UiState, server: Boolean = false, backup: Boolean = false) = signInStack(state, open = true, server, backup).drop(1)

    // @feature:account.login
    @Test
    fun closedOnlyTheFirstScreenShows() {
        assertEquals(listOf(start), signInStack(out, open = false))
        // Whatever still waits of a sign-in that was left.
        assertEquals(listOf(start), signInStack(out.copy(twoStep = true, forgot = Forgot("s", "e")), open = false))
    }

    // @feature:account.login
    @Test
    fun eachStepLiesOverTheOneItCameFrom() {
        assertEquals(listOf(logIn), pages(out))
        assertEquals(listOf(logIn, SignInPage.Server), pages(out, server = true))
        assertEquals(listOf(logIn, SignInPage.Browser), pages(out.copy(browserAsked = true)))
        assertEquals(listOf(logIn, SignInPage.TwoStep), pages(out.copy(twoStep = true)))
        assertEquals(listOf(logIn, SignInPage.TwoStep, SignInPage.BackupCode), pages(out.copy(twoStep = true), backup = true))
        assertEquals(listOf(logIn, SignInPage.Recover), pages(out.copy(recoverKey = RecoverAsk(false))))
        val link = LinkShown(LinkPhase.Waiting, null, null)
        assertEquals(listOf(logIn, SignInPage.Recover, SignInPage.DeviceLink), pages(out.copy(recoverKey = RecoverAsk(false), linkShown = link)))
        assertEquals(listOf(logIn, SignInPage.SignUp), pages(out.copy(signingUp = true)))
        assertEquals(listOf(logIn, SignInPage.SignUp, SignInPage.SignUpCode), pages(out.copy(signingUp = true, signUpCodeTo = "a@example.com")))
    }

    // @feature:account.forgot-password
    // @feature:account.reset-recovery-key
    @Test
    fun aForgottenPasswordGoesOnFromTheLogIn() {
        assertEquals(listOf(logIn, SignInPage.Forgot), pages(out.copy(forgot = Forgot("s", "e"))))
        assertEquals(listOf(logIn, SignInPage.ForgotSent), pages(out.copy(forgot = Forgot("s", "e", sentTo = "e"))))
        fun reset(step: ResetStep, kept: Boolean = false) = pages(out.copy(reset = Reset("s", "t", "e", step = step, keyKept = kept)))
        assertEquals(listOf(logIn, SignInPage.ResetCheck), reset(ResetStep.Checking))
        assertEquals(listOf(logIn, SignInPage.ResetKey), reset(ResetStep.Key))
        assertEquals(listOf(logIn, SignInPage.ResetKey, SignInPage.StartOver), reset(ResetStep.StartOver))
        assertEquals(listOf(logIn, SignInPage.ResetKey, SignInPage.ResetPassword), reset(ResetStep.Password, kept = true))
        assertEquals(listOf(logIn, SignInPage.ResetPassword), reset(ResetStep.Password))
    }

    // @feature:account.sign-up-invite-only
    @Test
    fun anInvitationSignsUpAtOnce() {
        val join = out.copy(join = Join("https://e.example", "tok"), signingUp = true)
        assertEquals(listOf(SignInPage.SignUp), pages(join))
        assertEquals(listOf(SignInPage.SignUp, SignInPage.SignUpCode), pages(join.copy(signUpCodeTo = "e")))
        assertEquals(listOf(SignInPage.JoinExpired), pages(join.copy(join = join.join!!.copy(expired = true))))
        // "I already have an account" of it.
        assertEquals(listOf(logIn), pages(join.copy(signingUp = false)))
    }

    // @feature:backup.recovery-key
    @Test
    fun aNewRecoveryKeyHasToBeSavedWhateverElseShowed() {
        val key = out.copy(recoveryKey = RecoveryKey("ABCD"))
        assertEquals(SignInPage.SaveKey, signInStack(key, open = false).last())
        assertEquals(SignInPage.SaveKey, signInStack(key.copy(twoStep = true), open = true).last())
        assertTrue(signInHeld(SignInPage.SaveKey, busy = false))
        // Elsewhere Back is there, but for the pages that wait for an answer.
        for (page in listOf(SignInPage.Browser, SignInPage.SignUp, SignInPage.BackupCode)) {
            assertFalse(signInHeld(page, busy = false))
            assertTrue(signInHeld(page, busy = true))
        }
        // An invitation's is only closed, and a code's check is given up.
        assertFalse(signInHeld(SignInPage.SignUp, busy = true, free = true))
        assertFalse(signInHeld(SignInPage.TwoStep, busy = true))
        assertFalse(signInHeld(SignInPage.LogIn, busy = true))
    }

    @Test
    fun onlyDigitsOfACodeCount() {
        assertEquals("123456", codeDigits(" 123 456 "))
        assertEquals("123456", codeDigits("1234567"))
        assertEquals("12", codeDigits("a1-2"))
    }

    // @feature:account.login
    @Test
    fun anotherServerIsLookedForBeforeItsUsed() {
        val methods = HttpResponse(200, """{"signup":true}""".toByteArray())
        val asked = mutableListOf<String>()
        fun look(typed: String, online: Boolean = true, ask: () -> HttpResponse) = lookForServer(typed, { online }) { asked += it; ask() }
        assertEquals(ServerFound.Here("https://tasks.example.org"), look(" Tasks.Example.org/ ") { methods })
        assertEquals(listOf("https://tasks.example.org"), asked)
        assertEquals(ServerFound.None, look("tasks.example.org") { HttpResponse(200, "<html>".toByteArray()) })
        assertEquals(ServerFound.None, look("tasks.example.org") { HttpResponse(404, methods.body) })
        assertEquals(ServerFound.None, look("tasks.example.org") { throw IOException() })
        assertEquals(ServerFound.Offline, look("tasks.example.org", online = false) { throw IOException() })
        assertEquals(ServerFound.Plain, look("http://tasks.example.org") { throw PlainHttpRefused() })
    }

    // @feature:account.login
    @Test
    fun aServerThatDoesntAnswerIsSaidAndNotUsed() {
        val used = mutableListOf<String>()
        var answer: CompletableDeferred<ServerFound> = CompletableDeferred()
        rule.setContent { EnsydoTheme { ServerBody(DEFAULT_SERVER, { answer.await() }, { used += it }, {}) } }
        rule.onNodeWithTag("signin-server-use").assertIsNotEnabled()
        rule.onNodeWithTag("signin-server-default").assertDoesNotExist()
        rule.onNodeWithTag("signin-server").performTextInput("tasks.example.org")
        rule.onNodeWithTag("signin-server-use").performClick()
        // Asked once: it waits for the answer.
        rule.onNodeWithTag("signin-server-use").assertIsNotEnabled()
        answer.complete(ServerFound.None)
        rule.onNodeWithTag("signin-server-error").assertExists()
        assertEquals(emptyList<String>(), used)
        rule.onNodeWithTag("signin-server").performTextReplacement("tasks.example.com")
        rule.onNodeWithTag("signin-server-error").assertDoesNotExist()
        answer = CompletableDeferred(ServerFound.Here("https://tasks.example.com"))
        rule.onNodeWithTag("signin-server-use").performClick()
        rule.waitForIdle()
        assertEquals(listOf("https://tasks.example.com"), used)
    }

    /** Ensydo's own server is never named; another one is, with the way to change it and back. */
    // @feature:account.login
    @Test
    fun onlyAnotherServerIsNamed() {
        val taps = mutableListOf<String>()
        lateinit var fields: SignInFields
        var page by mutableStateOf(false)
        rule.setContent {
            fields = rememberSignInFields(out)
            EnsydoTheme {
                if (page) ServerBody(fields.server, { ServerFound.None }, { fields.server = it; page = false }, {})
                else SignInBody(out, fields = fields, onServer = { taps += "server"; page = true }) { s, _, _ -> taps += s }
            }
        }
        rule.onNodeWithTag("signin-server-line").assertDoesNotExist()
        rule.runOnIdle { fields.server = "https://tasks.example.org" }
        // Plain http is said; https isn't.
        rule.onNodeWithTag("signin-server-line").assertTextContains("tasks.example.org")
        rule.runOnIdle { fields.server = "http://192.0.2.7:8080" }
        rule.onNodeWithTag("signin-server-line").assertTextContains("http://192.0.2.7:8080")
        rule.runOnIdle { fields.server = "https://tasks.example.org" }
        rule.onNodeWithTag("signin-server-line").assertTextContains("tasks.example.org").performClick()
        rule.onNodeWithTag("signin-server").assertTextContains("tasks.example.org")
        rule.onNodeWithTag("signin-server-default").performClick()
        rule.onNodeWithTag("signin-server-line").assertDoesNotExist()
        assertEquals(listOf("server"), taps)
        assertEquals(DEFAULT_SERVER, fields.server)
    }

    /** The page says whose invitation it is: what's typed goes to that server, whichever was chosen for the log-in since. */
    // @feature:account.sign-up-invite-only
    @Test
    fun anInvitationGoesToItsOwnServer() {
        val sent = mutableListOf<String>()
        lateinit var fields: SignInFields
        rule.setContent {
            val joining = out.copy(join = Join("https://tasks.example.org", "tok"), signingUp = true)
            fields = rememberSignInFields(joining)
            EnsydoTheme { SignInBody(joining, onSignUp = { s, _, _ -> sent += s }, fields = fields) { _, _, _ -> } }
        }
        rule.runOnIdle { fields.server = "https://other.example.com" }
        rule.onNodeWithTag("join-sub").assertTextContains("tasks.example.org", substring = true)
        rule.onNodeWithTag("signin-email").performTextInput("ada@example.com")
        rule.onNodeWithTag("signin-password").performTextInput("secret words")
        rule.onNodeWithTag("signup-submit").performScrollTo().performClick()
        assertEquals(listOf("https://tasks.example.org"), sent)
    }

    /** The question about tasks kept aside waits until the only copy of the recovery key is saved. */
    // @feature:sync.start
    // @feature:backup.recovery-key
    @Test
    fun aNewRecoveryKeyIsSavedBeforeTheKeptTasksAreAskedAbout() {
        val asks = out.copy(localTasks = LocalTasksAsk(LocalCounts(3, emptyList(), 0, 0)))
        assertEquals(asks.localTasks, asks.localTasksNow)
        assertNull(asks.copy(recoveryKey = RecoveryKey("ABCD")).localTasksNow)
    }

    /** What was typed is still there on the way back from another page. */
    // @feature:account.login
    @Test
    fun whatWasTypedStays() {
        lateinit var fields: SignInFields
        var away by mutableStateOf(false)
        rule.setContent {
            fields = rememberSignInFields(out)
            EnsydoTheme { if (!away) SignInBody(out, fields = fields) { _, _, _ -> } }
        }
        rule.onNodeWithTag("signin-email").performTextInput("ada@example.com")
        rule.onNodeWithTag("signin-password").performTextInput("secret words")
        away = true
        rule.waitForIdle()
        away = false
        rule.onNodeWithTag("signin-email").assertTextContains("ada@example.com")
        assertEquals("secret words", fields.password)
    }
}
