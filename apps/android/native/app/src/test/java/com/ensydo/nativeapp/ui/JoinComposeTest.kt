package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.Join
import com.ensydo.nativeapp.LinkAsk
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** Signing up through an invitation link: the join form, the expired invitation, and signed in already. */
class JoinComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()
    private val invited = Join("https://tasks.example.org:8443", "tok", from = "Ada", email = "bob@example.com")
    private val joining = UiState(phase = Phase.SignedOut, signingUp = true, join = invited)

    // @feature:account.sign-up-invite-only
    @Test
    fun theJoinFormNamesWhoInvitedAndSignsUpOnTheirServer() {
        rule.setContent {
            EnsydoTheme {
                Column {
                    SignInBody(
                        joining,
                        onSignUp = { s, e, p -> taps += "signUp:$s:$e:$p" },
                        onMode = { up, s -> taps += "mode:$up:$s" },
                    ) { _, _, _ -> }
                }
            }
        }
        rule.onNodeWithText("Ada invited you").assertIsDisplayed()
        rule.onNodeWithTag("join-sub").assertTextContains("to Ensydo on tasks.example.org:8443.")
        // The invitation names the server: no field for it.
        assertFalse(rule.onAllNodes(androidx.compose.ui.test.hasTestTag("signin-server")).fetchSemanticsNodes().isNotEmpty())
        rule.onNodeWithTag("signin-email").assertTextContains("bob@example.com")
        rule.onNodeWithTag("signin-password").performTextInput("correct horse")
        rule.onNodeWithTag("signup-submit").performClick()
        rule.onNodeWithTag("signin-mode").assertTextContains("Already have an account? Log in").performScrollTo().performClick()
        assertEquals(
            listOf(
                "signUp:https://tasks.example.org:8443:bob@example.com:correct horse",
                "mode:false:https://tasks.example.org:8443",
            ),
            taps,
        )
    }

    // @feature:account.sign-up-invite-only
    @Test
    fun anInvitationWithoutSenderOrAddressStillJoins() {
        val anon = joining.copy(join = Join("https://e.example", "tok"))
        rule.setContent { EnsydoTheme { Column { SignInBody(anon) { _, _, _ -> } } } }
        rule.onNodeWithText("You're invited").assertIsDisplayed()
        rule.onNodeWithTag("join-sub").assertTextContains("to Ensydo on e.example.")
    }

    // @feature:account.sign-up-invite-only
    @Test
    fun anExpiredInvitationOffersStartingWithoutAnAccountOrLoggingIn() {
        rule.setContent {
            EnsydoTheme { Column { JoinExpiredBody(onStart = { taps += "start" }, onLogin = { taps += "login" }) } }
        }
        rule.onNodeWithText("This invitation has expired").assertIsDisplayed()
        rule.onNodeWithTag("join-expired-start").performClick()
        rule.onNodeWithTag("join-expired-login").performClick()
        assertEquals(listOf("start", "login"), taps)
        assertFalse(rule.onAllNodes(androidx.compose.ui.test.hasTestTag("move-cancel")).fetchSemanticsNodes().isNotEmpty())
    }

    /** Expired over a local profile whose tasks wait for it: they can come back from there too. */
    // @feature:account.app-handoff
    @Test
    fun anExpiredInvitationOverALocalProfileOffersKeepingThisDevice() {
        rule.setContent {
            EnsydoTheme { Column { JoinExpiredBody(onStart = { taps += "start" }, onLogin = { taps += "login" }, onKeepThisDevice = { taps += "keep" }) } }
        }
        rule.onNodeWithTag("move-cancel").assertTextContains("Keep using this device only").performClick()
        assertEquals(listOf("keep"), taps)
    }

    /** Log in (or Start syncing's sign-up) while a local profile's tasks wait: the way back is there too (the web's move-cancel). */
    // @feature:account.app-handoff
    @Test
    fun loggingInWhileTheTasksWaitOffersKeepingThisDevice() {
        val waiting = UiState(phase = Phase.SignedOut, localMoving = true)
        rule.setContent { EnsydoTheme { Column { SheetForm { SignInBody(waiting, onKeepThisDevice = { taps += "keep" }) { _, _, _ -> } } } } }
        rule.onNodeWithTag("move-cancel").performScrollTo().assertTextContains("Keep using this device only").performClick()
        assertEquals(listOf("keep"), taps)
    }

    // @feature:account.sign-up-invite-only
    @Test
    fun aJoinLinkWhileSignedInSaysToLogOutFirst() {
        rule.setContent { EnsydoTheme { JoinSignedInDialog(onDone = { taps += "done" }) } }
        rule.onNodeWithText("This app is signed in already. Log out first to use the invitation.").assertIsDisplayed()
        rule.onNodeWithTag("join-signed-in-done").performClick()
        rule.waitForIdle()
        assertEquals(listOf("done"), taps)
    }

    // @feature:account.sign-up-invite-only
    @Test
    fun anInvitationForAnotherServerIsAskedAboutFirst() {
        assertNull(LinkAsk.of("https://app.ensydo.com"))
        val ask = LinkAsk.of("https://evil.example:8443")!!
        rule.setContent { EnsydoTheme { LinkAskDialog(ask, onAnswer = { taps += "$it" }) } }
        rule.onNodeWithText("Join on evil.example:8443?").assertIsDisplayed()
        rule.onNodeWithText("app.ensydo.com", substring = true).assertIsDisplayed()
        rule.onNodeWithTag("link-ask-ok").performClick()
        rule.onNodeWithTag("link-ask-cancel").performClick()
        rule.waitForIdle()
        assertEquals(listOf("true", "false"), taps)
    }

    // @feature:account.forgot-password
    @Test
    fun aResetLinkForAnotherServerIsAskedAboutFirst() {
        val ask = LinkAsk.of("https://evil.example", reset = true)!!
        rule.setContent { EnsydoTheme { LinkAskDialog(ask, onAnswer = {}) } }
        rule.onNodeWithText("Reset your password on evil.example?").assertIsDisplayed()
    }

    // @feature:account.app-handoff
    @Test
    fun aBrowsersLinkForAnotherServerIsAskedAboutFirst() {
        assertNull(LinkAsk.of("https://app.ensydo.com", login = true))
        val ask = LinkAsk.of("https://evil.example", login = true)!!
        rule.setContent { EnsydoTheme { LinkAskDialog(ask, onAnswer = { taps += "$it" }) } }
        rule.onNodeWithText("Log in on evil.example?").assertIsDisplayed()
        rule.onNodeWithTag("link-ask-cancel").performClick()
        rule.waitForIdle()
        assertEquals(listOf("false"), taps)
    }

    // @feature:account.app-handoff
    @Test
    fun anInvitationOverALocalProfileSaysItsTasksMoveIn() {
        rule.setContent { EnsydoTheme { LinkAskDialog(LinkAsk("https://app.ensydo.com", local = true), onAnswer = { taps += "$it" }) } }
        rule.onNodeWithText("Join on app.ensydo.com?").assertIsDisplayed()
        // Its own server: nothing about another one.
        rule.onNodeWithText(
            "It would make an account on app.ensydo.com and move the tasks on this device into it. Continue only if you expected an invitation.",
        ).assertIsDisplayed()
        rule.onNodeWithTag("link-ask-ok").performClick()
        assertEquals(listOf("true"), taps)
    }

    // @feature:account.app-handoff
    @Test
    fun anInvitationOverALocalProfileOnAnotherServerSaysBoth() {
        rule.setContent { EnsydoTheme { LinkAskDialog(LinkAsk("https://tasks.example", local = true), onAnswer = {}) } }
        rule.onNodeWithText("This invitation is for another server than app.ensydo.com.", substring = true).assertIsDisplayed()
        rule.onNodeWithText("It would make an account on tasks.example and move", substring = true).assertIsDisplayed()
    }

    // @feature:account.app-handoff
    @Test
    fun theInvitationOverALocalProfileOffersKeepingThisDevice() {
        val waiting = joining.copy(localMoving = true)
        rule.setContent { EnsydoTheme { Column { SheetForm { SignInBody(waiting, onKeepThisDevice = { taps += "keep" }) { _, _, _ -> } } } } }
        rule.onNodeWithTag("move-cancel").performScrollTo().assertTextContains("Keep using this device only").performClick()
        assertEquals(listOf("keep"), taps)
    }

    // @feature:account.sign-up-invite-only
    @Test
    fun anInvitationWithNoTasksWaitingHasNoWayBack() {
        rule.setContent { EnsydoTheme { Column { SignInBody(joining) { _, _, _ -> } } } }
        assertFalse(rule.onAllNodes(androidx.compose.ui.test.hasTestTag("move-cancel")).fetchSemanticsNodes().isNotEmpty())
    }
}
