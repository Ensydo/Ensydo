package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.SignInBody
import org.junit.Assert.assertEquals
import org.junit.Test

/** The privacy note: under Create account (the web's EncryptedNote), and the Privacy link of the other ways to log in. */
class PrivacyNoteComposeTest : NotesComposeTest() {
    // @feature:account.privacy-note
    @Test
    fun createAccountSaysTheServerCantReadAndOpensTheNote() {
        rule.setContent { EnsydoTheme { Column { SheetForm { SignInBody(UiState(phase = Phase.SignedOut, signingUp = true)) { _, _, _ -> } } } } }
        rule.onNodeWithTag("privacy-short").performScrollTo().assertIsDisplayed()
        rule.onNodeWithTag("privacy-open").performScrollTo().performClick()
        rule.onNodeWithTag("privacy-note").assertExists()
    }

    // @feature:account.privacy-note
    @Test
    fun signingInOffersTheNoteByItsLink() {
        rule.setContent { EnsydoTheme { Column { SheetForm { SignInBody(UiState(phase = Phase.SignedOut)) { _, _, _ -> } } } } }
        assertEquals(0, count("privacy-short"))
        rule.onNodeWithTag("signin-more").performScrollTo().performClick()
        rule.onNodeWithTag("login-privacy").performScrollTo().performClick()
        rule.onNodeWithTag("privacy-note").assertExists()
    }

    // @feature:account.privacy-note
    @Test
    fun whatTheServerSaidFillsTheNoteIn() {
        rule.setContent { EnsydoTheme { Column(Modifier.verticalScroll(rememberScrollState())) { PrivacyNote(sampleInstance) } } }
        rule.onNodeWithText("This server is run by Ada Lovelace.").assertExists()
        rule.onNodeWithTag("privacy-operator-email").assertExists()
        rule.onNodeWithText("This server collects none.").assertDoesNotExist()
        rule.onNodeWithText("On until you turn off Send diagnostics (Settings › Privacy & security).").assertExists()
        rule.onNodeWithText("On Android the phone sets reminders itself. The server only wakes the app to sync, through UnifiedPush, with no content and no IDs.").assertExists()
        rule.onNodeWithText("Emails").assertDoesNotExist()
    }

    // @feature:account.privacy-note
    @Test
    fun withoutTheServerTheNoteStaysGeneral() {
        rule.setContent { EnsydoTheme { Column(Modifier.verticalScroll(rememberScrollState())) { PrivacyNote(null) } } }
        rule.onNodeWithText("Questions and requests go to whoever runs this server.").assertExists()
        assertEquals(0, count("privacy-operator"))
        rule.onNodeWithText("Emails").assertExists()
    }
}
