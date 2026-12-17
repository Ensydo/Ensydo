package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/** Settings › Account's safety code and Delete account: the lists handed over, the password, and the last word. */
class DeleteAccountComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()

    private fun section(state: AccountSettingsState, model: DeleteAccountModel? = sampleDelete, current: Boolean = true) = rule.setContent {
        EnsydoTheme {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                AccountSettingsSection(
                    state,
                    "a@example.com",
                    onShown = {},
                    onFormOpened = { taps += "opened" },
                    onSendCode = {},
                    onConfirmEmail = {},
                    onChangePassword = { _, _ -> },
                    deleteSheet = { close ->
                        DeleteAccountBody(
                            model,
                            state,
                            current = current,
                            onPick = { list, to -> taps += "pick:$list:$to" },
                            onDelete = { password, lists -> taps += "delete:$password:${lists.joinToString { "${it.list}>${it.to}" }}" },
                            onCancel = close,
                        )
                    },
                )
            }
        }
    }

    // @feature:account.safety-code
    @Test
    fun mySafetyCodeIsShown() {
        section(AccountSettingsState(emailVerified = true, safetyCode = "d1db 3b5d 5fda 7e21 285e 6501 646b 00e8"))
        rule.onNodeWithTag("my-fingerprint").performScrollTo().assertIsDisplayed()
        rule.onNodeWithText("d1db 3b5d 5fda 7e21 285e 6501 646b 00e8").assertIsDisplayed()
        rule.onNodeWithText("Your safety code").assertIsDisplayed()
    }

    // @feature:account.delete
    @Test
    fun deletingAsksForThePasswordAndTheTypedWord() {
        section(AccountSettingsState(emailVerified = true))
        rule.onNodeWithTag("delete-account-start").performScrollTo().performClick()
        assertEquals(listOf("opened"), taps)
        rule.onNodeWithText("Groceries").assertIsDisplayed()
        rule.onNodeWithText("Hand over to carol").assertIsDisplayed()
        rule.onNodeWithText("Deleted for everyone in it").assertIsDisplayed()
        rule.onNodeWithTag("delete-account-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("delete-account-password").performTextInput("secret-pw")
        rule.onNodeWithTag("delete-account-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("delete-account-word").performScrollTo().performTextInput("DELET")
        rule.onNodeWithTag("delete-account-confirm").performScrollTo().assertIsEnabled().performClick()
        rule.onNodeWithText("Type DELETE to confirm.").assertIsDisplayed()
        assertEquals(listOf("opened"), taps)
        rule.onNodeWithTag("delete-account-word").performTextInput("e ")
        rule.onNodeWithTag("delete-account-confirm").performScrollTo().performClick()
        assertEquals(listOf("opened", "delete:secret-pw:l1>u3, l2>null"), taps)
    }

    // @feature:account.delete
    @Test
    fun aListIsHandedToAnotherOrDeleted() {
        section(AccountSettingsState(emailVerified = true))
        rule.onNodeWithTag("delete-account-start").performScrollTo().performClick()
        rule.onNodeWithText("Hand over to carol").performClick()
        rule.onNodeWithTag("delete-account-to-u2").performClick()
        rule.onNodeWithText("Hand over to carol").performClick()
        rule.onNodeWithTag("delete-account-to-none").performClick()
        assertEquals(listOf("opened", "pick:l1:u2", "pick:l1:null"), taps)
    }

    // @feature:account.delete
    @Test
    fun untilTheListsAreKnownTheDeleteWaits() {
        section(AccountSettingsState(emailVerified = true), sampleDelete.copy(ready = false, failed = true))
        rule.onNodeWithTag("delete-account-start").performScrollTo().performClick()
        rule.onNodeWithTag("delete-account-password").performTextInput("secret-pw")
        rule.onNodeWithTag("delete-account-confirm").assertIsNotEnabled()
        rule.onNodeWithText("That didn't work. Are you offline?").performScrollTo().assertIsDisplayed()
    }

    // @feature:account.delete
    @Test
    fun aPickWaitsForTheCoresListsBeforeTheDelete() {
        // Picked, and the core hasn't answered for the new pick yet: the old model's handovers
        // are the picks from before, so the delete waits.
        section(AccountSettingsState(emailVerified = true), current = false)
        rule.onNodeWithTag("delete-account-start").performScrollTo().performClick()
        rule.onNodeWithTag("delete-account-password").performTextInput("secret-pw")
        rule.onNodeWithTag("delete-account-word").performScrollTo().performTextInput("DELETE")
        rule.onNodeWithTag("delete-account-confirm").performScrollTo().assertIsNotEnabled()
    }

    // @feature:account.delete
    @Test
    fun aWrongPasswordIsSaid() {
        section(AccountSettingsState(emailVerified = true, deleteError = "invalid_credentials"))
        rule.onNodeWithTag("delete-account-start").performScrollTo().performClick()
        rule.onNodeWithTag("delete-account-error").performScrollTo().assertIsDisplayed()
    }
}

internal val sampleDelete = DeleteAccountModel(
    lists = listOf(
        HandoverRow("l1", "Groceries", listOf(Heir("u2", "bob"), Heir("u3", "carol")), "u3"),
        HandoverRow("l2", "", listOf(Heir("u4", "dave")), null),
    ),
    handovers = listOf(Handover("l1", "u3"), Handover("l2", null)),
    ready = true,
    failed = false,
)
