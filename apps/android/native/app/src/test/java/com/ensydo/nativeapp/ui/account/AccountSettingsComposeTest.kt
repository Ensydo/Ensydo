package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/** Settings › Account: the email's and the password's rows, and their forms. */
class AccountSettingsComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()

    private fun section(state: AccountSettingsState) = rule.setContent {
        EnsydoTheme {
            AccountSettingsSection(
                state,
                "a@example.com",
                onShown = { taps += "shown" },
                onFormOpened = { taps += "opened" },
                onSendCode = { taps += "send" },
                onConfirmEmail = { taps += "confirm:$it" },
                onChangePassword = { cur, next -> taps += "change:$cur:$next" },
            )
        }
    }

    // @feature:account.email-confirm
    @Test
    fun anUnconfirmedEmailOffersConfirmAndMailsTheCode() {
        section(AccountSettingsState(emailVerified = false))
        rule.onNodeWithText("a@example.com").assertIsDisplayed()
        rule.onNodeWithTag("settings-email-unconfirmed").assertIsDisplayed()
        rule.onNodeWithTag("settings-email-action").performClick()
        rule.onNodeWithTag("email-confirm-submit").assertIsDisplayed()
        assertEquals(listOf("shown", "opened", "send"), taps)
    }

    // @feature:account.email-confirm
    @Test
    fun aConfirmedEmailSaysSoWithoutConfirm() {
        section(AccountSettingsState(emailVerified = true))
        rule.onNodeWithText("Confirmed").assertIsDisplayed()
        assertEquals(0, count("settings-email-action"))
    }

    // @feature:account.email-confirm
    @Test
    fun justConfirmedSaysTheListsCanBeShared() {
        section(AccountSettingsState(emailVerified = true, emailConfirmed = true))
        rule.onNodeWithText("Your email is confirmed. People can share lists with you now.").assertIsDisplayed()
    }

    // @feature:account.change-password
    @Test
    fun passwordRowOpensTheFormAndSaysWhenChanged() {
        var state by mutableStateOf(AccountSettingsState(emailVerified = true))
        rule.setContent {
            EnsydoTheme {
                AccountSettingsSection(state, "a@example.com", {}, { taps += "opened" }, {}, {}, { c, n -> taps += "change:$c:$n" })
            }
        }
        rule.onNodeWithTag("settings-password-action").performClick()
        rule.onNodeWithTag("password-current").performTextInput("old password")
        rule.onNodeWithTag("password-new").performTextInput("new password")
        rule.onNodeWithTag("password-repeat").performTextInput("new password")
        rule.onNodeWithTag("password-submit").performClick()
        assertEquals(listOf("opened", "change:old password:new password"), taps)
        state = state.copy(passwordChanged = true)
        rule.waitForIdle()
        assertEquals(0, count("password-submit"))
        rule.onNodeWithText("Password changed. Your other devices were logged out.").assertIsDisplayed()
    }

    // @feature:account.change-password
    @Test
    fun changePasswordChecksTheRepeatHere() {
        rule.setContent {
            EnsydoTheme { Column { ChangePasswordBody(AccountSettingsState(), { c, n -> taps += "change:$c:$n" }, { taps += "cancel" }) } }
        }
        rule.onNodeWithTag("password-current").performTextInput("old password")
        rule.onNodeWithTag("password-new").performTextInput("new password")
        rule.onNodeWithTag("password-repeat").performTextInput("other password")
        rule.onNodeWithTag("password-submit").performClick()
        rule.onNodeWithText("The passwords don't match.").assertIsDisplayed()
        rule.onNodeWithTag("password-cancel").performClick()
        assertEquals(listOf("cancel"), taps)
    }

    // @feature:account.change-password
    @Test
    fun changePasswordSaysTheCoresFailure() {
        rule.setContent {
            EnsydoTheme { Column { ChangePasswordBody(AccountSettingsState(passwordError = "invalid_credentials"), { _, _ -> }, {}) } }
        }
        rule.onNodeWithText("The current password is wrong.").assertIsDisplayed()
    }

    // @feature:account.change-password
    @Test
    fun aShortNewPasswordCantBeSent() {
        rule.setContent {
            EnsydoTheme { Column { ChangePasswordBody(AccountSettingsState(), { c, n -> taps += "change:$c:$n" }, {}) } }
        }
        rule.onNodeWithTag("password-current").performTextInput("old password")
        rule.onNodeWithTag("password-new").performTextInput("short")
        rule.onNodeWithTag("password-repeat").performTextInput("short")
        rule.onNodeWithTag("password-submit").performClick()
        assertEquals(emptyList<String>(), taps)
    }

    // @feature:account.email-confirm
    @Test
    fun theCodeConfirmsAndANewOneCanBeMailed() {
        rule.setContent {
            EnsydoTheme {
                Column {
                    ConfirmEmailBody(
                        AccountSettingsState(emailVerified = false, codeSent = true),
                        "a@example.com",
                        onSendCode = { taps += "send" },
                        onConfirm = { taps += "confirm:$it" },
                        onCancel = { taps += "cancel" },
                    )
                }
            }
        }
        rule.onNodeWithText("We sent a 6-digit code to a@example.com. It works for 15 minutes.").assertIsDisplayed()
        rule.onNodeWithTag("email-confirm-code").performTextInput("12 34 56")
        rule.onNodeWithTag("email-confirm-submit").performClick()
        rule.onNodeWithTag("email-confirm-again").performClick()
        assertEquals(listOf("confirm:123456", "send"), taps)
    }

    // @feature:account.email-confirm
    @Test
    fun aWrongCodeAndAServerWithoutMailAreSaid() {
        var state by mutableStateOf(AccountSettingsState(emailVerified = false, codeSent = true, emailError = "wrong_code"))
        rule.setContent { EnsydoTheme { Column { ConfirmEmailBody(state, "a@example.com", {}, { taps += "confirm:$it" }, {}) } } }
        rule.onNodeWithText("That code doesn't match. Check the newest email from Ensydo.").assertIsDisplayed()
        // The wrong code is cleared: nothing to confirm until a full one is typed.
        rule.onNodeWithTag("email-confirm-submit").performClick()
        assertEquals(emptyList<String>(), taps)
        state = AccountSettingsState(emailVerified = false, emailError = "no_mail")
        rule.onNodeWithText("This server can't send email, so there's no code to confirm with.").assertIsDisplayed()
    }
}
