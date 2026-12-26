package com.ensydo.nativeapp.ui.account

import android.net.Uri
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasTestTag
import androidx.core.app.ActivityOptionsCompat
import com.ensydo.nativeapp.notes.inSight
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/** Settings' new recovery key: the password, the key to keep, the key typed in again; and the check's dialog. */
class RecoveryKeyComposeTest : NotesComposeTest() {
    private val sent = mutableListOf<String>()
    private val key = RecoveryKey("K7QM-2P4D-9XHV-RT3B-WC8N-JF5A-6EZG-YS1K")

    // @feature:backup.recovery-key-new
    // @feature:backup.recovery-key
    @Test
    fun aNewKeyIsShownThenTypedAgainBeforeItsSaved() {
        var state by mutableStateOf(NewRecoveryKeyState())
        val actions = RecoveryKeyActionsVm(
            onNew = { sent += "new:$it" },
            onSave = { sent += "save:$it" },
            onClose = { sent += "close" },
        )
        rule.setContent { EnsydoTheme { Column { NewRecoveryKeyBody(state, "a@example.com", actions) { sent += "cancel" } } } }
        // TalkBack says each step's title as it comes, and an error stays with its field.
        fun step(title: String) = rule.onNode(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, title)).assertExists()
        fun error(tag: String, text: String) = rule.onNodeWithTag(tag).assert(SemanticsMatcher.expectValue(SemanticsProperties.Error, text))
        step("Recovery key")
        state = NewRecoveryKeyState(error = "wrong_password")
        error("key-current", rule.onNodeWithTag("key-error").fetchSemanticsNode().config[SemanticsProperties.Text].single().text)
        rule.onNodeWithTag("key-continue").assertIsNotEnabled()
        rule.onNodeWithTag("key-current").performTextInput("hunter22")
        rule.onNodeWithTag("key-continue").performClick()
        assertEquals(listOf("new:hunter22"), sent)
        // The core's answer: the key, with ways to keep it.
        state = NewRecoveryKeyState(key = key)
        rule.onNodeWithText("K7QM-2P4D-9XHV-RT3B\nWC8N-JF5A-6EZG-YS1K").assertIsDisplayed()
        step("Save your recovery key")
        rule.onNodeWithTag("rk-copy").assertIsDisplayed()
        rule.onNodeWithTag("rk-download").assertIsDisplayed()
        rule.onNodeWithTag("rk-pdf").assertIsDisplayed()
        rule.onNodeWithTag("rk-next").performClick()
        // Out of sight now; typed in again.
        assertEquals(0, count("rk-key"))
        step("Type your recovery key")
        rule.onNodeWithTag("rk-confirm").performTextInput("k7qm 2p4d")
        rule.onNodeWithTag("rk-save").performClick()
        assertEquals(listOf("new:hunter22", "save:k7qm 2p4d"), sent)
        // Not the same: the core says so, and the key can be shown again.
        state = state.copy(error = "not_same")
        rule.onNodeWithText("That's not the same key. Check it and try again.").assertIsDisplayed()
        error("rk-confirm", "That's not the same key. Check it and try again.")
        rule.onNodeWithTag("rk-show-again").performClick()
        rule.onNodeWithTag("rk-key").assertIsDisplayed()
    }

    // @feature:backup.recovery-key-check
    @Test
    fun theCheckSendsTheKeyTypedAndSaysAWrongOne() {
        var state by mutableStateOf(RecoveryCheckState(dialog = true))
        val actions = RecoveryCheckActions({}, {}, {}, onSubmit = { sent += "check:$it" }, onDone = { sent += "done" })
        rule.setContent { EnsydoTheme { RecoveryCheckDialog(state, actions) } }
        rule.onNodeWithTag("recovery-check-submit").assertIsNotEnabled()
        rule.onNodeWithTag("recovery-check-input").performTextInput("K7QM")
        rule.onNodeWithTag("recovery-check-submit").performClick()
        assertEquals(listOf("check:K7QM"), sent)
        state = state.copy(error = "wrong")
        rule.onNodeWithTag("recovery-check-error").assertIsDisplayed()
    }

    // A file the picker made that can't be written (a full disk, a cloud provider that fails):
    // said, so nobody believes the key is saved when it isn't.
    // @feature:backup.recovery-key
    @Test
    fun aKeyFileThatCouldntBeWrittenSaysSo() {
        val errors = mutableListOf<String?>()
        // The picker hands back a document nobody can write.
        val picker = object : ActivityResultRegistryOwner {
            override val activityResultRegistry = object : ActivityResultRegistry() {
                override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                    dispatchResult(requestCode, Uri.parse("content://com.ensydo.nowhere/key"))
                }
            }
        }
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalActivityResultRegistryOwner provides picker) {
                    RecoveryKeyActions(key, "a@example.com", onError = { errors += it })
                }
            }
        }
        rule.onNode(hasTestTag("rk-download") and inSight).performClick()
        await { errors.isNotEmpty() }
        assertEquals(listOf("Couldn't save the file. Copy the key or save it as a PDF instead."), errors)
        rule.onNode(hasTestTag("rk-pdf") and inSight).performClick()
        await { errors.size == 2 }
        assertEquals("Couldn't make the PDF. Copy the key or download it as a text file instead.", errors[1])
    }
}
