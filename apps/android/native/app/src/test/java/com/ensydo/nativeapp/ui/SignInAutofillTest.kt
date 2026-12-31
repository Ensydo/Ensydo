package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.ServerFound
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

/** The log-in's fields say what they hold, so a password manager fills and saves them (the user's phone test: the email wasn't filled). */
@OptIn(ExperimentalTestApi::class)
class SignInAutofillTest : NotesComposeTest() {
    private fun kind(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentType)

    // @feature:account.login
    @Test
    fun theFieldsCarryTheirAutofillTypes() {
        rule.setContent { EnsydoTheme { Column { SignInBody(UiState()) { _, _, _ -> } } } }
        assertSame(EmailKind, kind("signin-email"))
        assertSame(ContentType.Password, kind("signin-password"))
    }

    @Test
    fun theServersAddressIsNotAutofilled() {
        rule.setContent { EnsydoTheme { ServerBody(DEFAULT_SERVER, { ServerFound.None }, {}, {}) } }
        assertNull(kind("signin-server"))
    }

    // @feature:account.login
    @Test
    fun whatIsTypedIsSignedInWith() {
        var sent: Triple<String, String, String>? = null
        rule.setContent { EnsydoTheme { Column { SignInBody(UiState()) { s, e, p -> sent = Triple(s, e, p) } } } }
        rule.onNodeWithTag("signin-email").performTextInput(" me@example.com ")
        rule.onNodeWithTag("signin-password").performTextInput("secret words")
        rule.onNodeWithTag("signin-submit").performTouchInput { click() }
        assertEquals(Triple("https://app.ensydo.com", "me@example.com", "secret words"), sent)
    }

    // @feature:account.login-two-step
    @Test
    fun theAuthenticatorCodeIsNotAutofilled() {
        rule.setContent { EnsydoTheme { Column { TwoStepBody(UiState(), onSubmit = {}, onBack = {}) } } }
        assertNull(kind("signin-code"))
    }

    // @feature:account.login
    @Test
    fun theEyeShowsThePasswordAndHidesItAgain() {
        rule.setContent { EnsydoTheme { Column { SignInBody(UiState()) { _, _, _ -> } } } }
        rule.onNodeWithTag("signin-password").performTextInput("secret words")
        fun shown() = rule.onNodeWithTag("signin-password").fetchSemanticsNode().config
            .getOrNull(SemanticsProperties.EditableText)?.text
        assertEquals("•".repeat(12), shown())
        rule.onNodeWithTag("signin-password-show").performTouchInput { click() }
        assertEquals("secret words", shown())
        rule.onNodeWithTag("signin-password-show").performTouchInput { click() }
        assertEquals("•".repeat(12), shown())
    }
}
