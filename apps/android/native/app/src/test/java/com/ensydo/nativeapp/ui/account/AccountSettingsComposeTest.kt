package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.SheetForm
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
                onChangeEmail = { to, password, code -> taps += "move:$to:$password:$code" },
                onOtherEmail = { taps += "other" },
            )
        }
    }

    // @feature:account.email-confirm
    @Test
    fun anUnconfirmedEmailOffersConfirmAndMailsTheCode() {
        section(AccountSettingsState(emailVerified = false))
        rule.onNodeWithText("a@example.com").assertIsDisplayed()
        rule.onNodeWithTag("settings-email-unconfirmed", useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithTag("settings-email-confirm").performClick()
        rule.onNodeWithTag("email-confirm-submit").assertIsDisplayed()
        assertEquals(listOf("shown", "opened", "send"), taps)
    }

    // @feature:account.email-confirm
    @Test
    fun aConfirmedEmailSaysSoWithoutConfirm() {
        section(AccountSettingsState(emailVerified = true))
        rule.onNodeWithText("Confirmed").assertIsDisplayed()
        assertEquals(0, count("settings-email-confirm"))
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
            EnsydoTheme { Column { SheetForm { ChangePasswordBody(AccountSettingsState(), { c, n -> taps += "change:$c:$n" }, { taps += "cancel" }) } } }
        }
        rule.onNodeWithTag("password-current").performTextInput("old password")
        rule.onNodeWithTag("password-new").performTextInput("new password")
        rule.onNodeWithTag("password-repeat").performTextInput("other password")
        rule.onNodeWithTag("password-submit").performScrollTo().performClick()
        rule.onNodeWithText("The passwords don't match.").performScrollTo().assertIsDisplayed()
        rule.onNodeWithTag("password-cancel").performScrollTo().performClick()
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

    // @feature:account.change-email
    @Test
    fun changingTheEmailAsksForThePasswordThenTheCodeAndSaysTheNewAddress() {
        var state by mutableStateOf(AccountSettingsState(emailVerified = true))
        rule.setContent {
            EnsydoTheme {
                AccountSettingsSection(
                    state, "a@example.com", {}, { taps += "opened" }, {}, {}, { _, _ -> },
                    onChangeEmail = { to, password, code -> taps += "move:$to:$password:$code" },
                )
            }
        }
        rule.onNodeWithTag("settings-email-action").performClick()
        rule.onNodeWithTag("email-change-new").performTextInput("b@example.com")
        // Not without the password.
        rule.onNodeWithTag("email-change-submit").performClick()
        rule.onNodeWithTag("email-change-password").performTextInput("my password")
        rule.onNodeWithTag("email-change-submit").performClick()
        assertEquals(listOf("opened", "move:b@example.com:my password:null"), taps)

        state = state.copy(emailChange = EmailChange(sentTo = "b@example.com"))
        rule.waitForIdle()
        rule.onNodeWithText("We sent a 6-digit code to b@example.com. It works for 15 minutes.").assertIsDisplayed()
        assertEquals(0, count("email-change-new"))
        assertEquals(0, count("email-change-password"))
        rule.onNodeWithTag("email-change-code").performTextInput("12 34 56")
        rule.onNodeWithTag("email-change-submit").performClick()
        assertEquals("move:b@example.com:my password:123456", taps.last())

        state = state.emailMoved("b@example.com")
        rule.waitForIdle()
        assertEquals(0, count("email-change-submit"))
        rule.onNodeWithText("Done: you sign in with b@example.com now.").assertIsDisplayed()
    }

    // @feature:account.change-email
    @Test
    fun aWrongCodeIsTypedAgainAndAnotherOneOrAddressCanBeAskedFor() {
        var state by mutableStateOf(EmailChange())
        rule.setContent {
            EnsydoTheme { Column { ChangeEmailBody(state, { to, _, code -> taps += "move:$to:$code" }, { taps += "other" }, {}) } }
        }
        rule.onNodeWithTag("email-change-new").performTextInput("b@example.com")
        rule.onNodeWithTag("email-change-password").performTextInput("my password")
        state = EmailChange(sentTo = "b@example.com")
        rule.waitForIdle()
        rule.onNodeWithTag("email-change-code").performTextInput("111111")
        state = state.failed("wrong_code")
        rule.waitForIdle()
        rule.onNodeWithText("That code doesn't match. Check the newest email from Ensydo.").assertIsDisplayed()
        // The wrong one is gone: nothing to send yet.
        rule.onNodeWithTag("email-change-submit").performClick()
        rule.onNodeWithTag("email-change-again").performClick()
        rule.onNodeWithTag("email-change-other").performClick()
        assertEquals(listOf("move:b@example.com:null", "other"), taps)
        // Changed elsewhere meanwhile: the password is asked for again.
        state = state.failed("invalid_credentials")
        rule.waitForIdle()
        assertEquals(null, state.sentTo)
        rule.onNodeWithTag("email-change-password").assertIsDisplayed()
    }

    // @feature:account.change-email
    @Test
    fun aFormThatLostItsPasswordAsksForItBesideTheCode() {
        rule.setContent {
            EnsydoTheme { Column { ChangeEmailBody(EmailChange(sentTo = "b@example.com"), { to, p, code -> taps += "move:$to:$p:$code" }, {}, {}) } }
        }
        rule.onNodeWithTag("email-change-code").performTextInput("123456")
        rule.onNodeWithTag("email-change-submit").performClick()
        rule.onNodeWithTag("email-change-password").performTextInput("my password")
        rule.onNodeWithTag("email-change-submit").performClick()
        assertEquals(listOf("move:b@example.com:my password:123456"), taps)
    }

    // @feature:account.change-email
    @Test
    fun aTakenAddressSaysSo() {
        rule.setContent {
            EnsydoTheme { Column { ChangeEmailBody(EmailChange(error = "email_taken"), { _, _, _ -> }, {}, {}) } }
        }
        rule.onNodeWithText("Another account signs in with that address.").assertIsDisplayed()
    }
}
