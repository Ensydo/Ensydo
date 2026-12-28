package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.movein.OnlyInOldCopy
import com.ensydo.nativeapp.movein.onlyInOldCopy
import com.ensydo.nativeapp.movein.withOldRest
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

    /** What only the old app has isn't read yet: the delete can't be answered before. */
    // @feature:app.move-in
    @Test
    fun untilTheOldAppsDataIsReadTheDeleteWaits() {
        val old = mutableStateOf(OnlyInOldCopy(null, known = false))
        rule.setContent {
            EnsydoTheme { Column { DeleteAccountBody(sampleDelete, AccountSettingsState(), true, { _, _ -> }, { _, _ -> }, {}, onlyInOldCopy = old.value) } }
        }
        rule.onNodeWithTag("delete-account-password").performTextInput("secret-pw")
        rule.onNodeWithTag("delete-account-word").performTextInput("DELETE")
        rule.onNodeWithTag("delete-account-confirm").assertIsNotEnabled()
        old.value = OnlyInOldCopy(null)
        rule.onNodeWithTag("delete-account-confirm").assertIsEnabled()
    }

    /** What the update couldn't move is only in the old app's data, which goes too. */
    // @feature:app.move-in
    @Test
    fun whatOnlyTheOldAppHasIsSaid() {
        rule.setContent {
            EnsydoTheme { Column { DeleteAccountBody(sampleDelete, AccountSettingsState(), true, { _, _ -> }, { _, _ -> }, {}, onlyInOldCopy = onlyInOldCopy(3)) } }
        }
        rule.onNodeWithText("3 entries from before the app’s update couldn’t be moved and are only on this phone. They’re deleted too.").assertIsDisplayed()
    }

    /** The form's own read of what only the old app's data has: said, and the delete waits no longer. */
    // @feature:app.move-in
    @Test
    fun theFormReadsWhatOnlyTheOldDataHas() = withOldRest(3) { said ->
        rule.setContent {
            EnsydoTheme { Column(Modifier.verticalScroll(rememberScrollState())) { DeleteAccountBody(sampleDelete, AccountSettingsState(), true, { _, _ -> }, { _, _ -> }, {}) } }
        }
        rule.onNodeWithTag("delete-account-password").performScrollTo().performTextInput("secret-pw")
        rule.onNodeWithTag("delete-account-word").performScrollTo().performTextInput("DELETE")
        rule.waitUntil(5_000) { rule.onAllNodes(hasText(said, substring = true)).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("delete-account-confirm").performScrollTo().assertIsEnabled()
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
