package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

class SignInMessageTest : NotesComposeTest() {
    private fun said(vararg codes: String): List<String> {
        val messages = mutableListOf<String>()
        rule.setContent {
            messages.clear()
            for (code in codes) messages += signInMessage(code)
        }
        rule.waitForIdle()
        return messages
    }

    @Test
    fun theCoresCodesReadAsWordsAndAnUnknownOneKeepsItsCode() {
        assertEquals(
            listOf(
                "Wrong email or password. Check both, or reset your password.",
                "That code doesn't match. Try the newest one.",
                "Too many attempts. Wait 15 minutes, then try again.",
                "Couldn't log you in. Try again. (http_503)",
            ),
            said("invalid_credentials", "wrong_code", "too_many_attempts", "http_503"),
        )
    }

    /** The errors were English in every language (gu2BJ9B8). */
    @Test
    @Config(qualifiers = "de")
    fun theyAreInTheAppsLanguage() {
        assertEquals(listOf("E-Mail oder Passwort falsch. Prüf beides oder setz dein Passwort zurück."), said("invalid_credentials"))
    }

    @Test
    fun aBackupCodeCanBeTypedInstead() {
        val sent = mutableListOf<String>()
        var state by mutableStateOf(UiState(phase = Phase.SignedOut, signInError = "wrong_code"))
        rule.setContent {
            EnsydoTheme { Column { TwoStepBody(state, { sent += it }, {}) } }
        }
        rule.onNodeWithTag("signin-error").assertTextEquals("That code doesn't match. Try the newest one.")
        rule.onNodeWithTag("signin-code-other").performClick()
        rule.onNodeWithText("Backup code").assertExists()
        rule.onNodeWithTag("signin-error").assertDoesNotExist()
        rule.onNodeWithTag("signin-code").performTextInput("abcd-1234")
        rule.onNodeWithTag("signin-code-submit").performClick()
        assertEquals(listOf("abcd-1234"), sent)
        // As the view model does: gone while it's sent, then the answer.
        state = state.copy(signInError = null)
        rule.waitForIdle()
        state = state.copy(signInError = "wrong_code")
        rule.onNodeWithTag("signin-error").assertTextEquals("That backup code doesn't work: it's wrong or used already.")
    }
}
