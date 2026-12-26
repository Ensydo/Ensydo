package com.ensydo.nativeapp.screens.settings

import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Settings for a profile on this device only (VGdZPQAR): what needs an account isn't there. */
class SettingsLocalComposeTest : NotesComposeTest() {
    private fun show(page: String, noAccount: Boolean, account: Boolean) {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalNoAccount provides noAccount) {
                    SettingsContent(
                        Appearance(),
                        SettingsModel(),
                        remember { Chrome() },
                        {},
                        page = page,
                        account = if (account) { { Text("the account") } } else null,
                    )
                }
            }
        }
    }

    private fun texts(text: String) = rule.onAllNodes(hasText(text), useUnmergedTree = true).fetchSemanticsNodes().size

    // @feature:onboarding.local-mode
    @Test
    fun aLocalProfilesPrivacyHasNoAccount() {
        show("privacy", noAccount = true, account = false)
        assertTrue(texts("Privacy") > 0)
        rule.onNodeWithTag("local-diagnostics").assertExists()
        // As the web's local privacy(): the report switches and the links, no account's switches.
        assertEquals(1, count("settings-ask-reports"))
        assertEquals(1, count("privacy-encryption"))
        assertEquals(0, count("settings-usage-stats"))
        assertEquals(0, count("not-yet"))
        assertEquals(0, texts("Privacy & security"))
    }

    // @feature:onboarding.local-mode
    @Test
    fun anAccountsPrivacyIsPrivacyAndSecurity() {
        show("privacy", noAccount = false, account = true)
        assertTrue(texts("Privacy & security") > 0)
        rule.onNodeWithText("the account").assertExists()
        assertEquals(0, count("local-diagnostics"))
    }

    // @feature:settings.agents
    @Test
    fun aLocalProfileHasNoAgents() {
        show("agents", noAccount = true, account = false)
        rule.onNodeWithTag("sync-needed-panel").assertExists()
    }

    /** The profile's card: where its tasks are, and Sync, which isn't a tap on the card. */
    // @feature:sync.start
    // @feature:onboarding.local-mode
    @Test
    fun aLocalProfilesCardStartsSyncing() {
        val did = mutableListOf<String>()
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalNoAccount provides true) {
                    SettingsHome(SearchCore(), sectionsSample(), remember { Chrome() }, onStartSync = { did += "sync" }) { id, _ -> did += id }
                }
            }
        }
        assertEquals(1, texts("Only on this device"))
        rule.onNodeWithTag("settings-start-sync").assertContentDescriptionEquals("Start syncing").performClick()
        rule.onNodeWithTag("settings-section-profile").performTouchInput { click(centerLeft + Offset(40f, 0f)) }
        assertEquals(listOf("sync", "profile"), did)
    }

    /** Start syncing's "Later" on the recovery key (434VYjvr): on top until one is saved, to where it's made. */
    // @feature:backup.recovery-key
    @Test
    fun anUnsavedRecoveryKeyIsSaidOnTop() {
        val opened = mutableListOf<String>()
        var unsaved by mutableStateOf(true)
        rule.setContent { EnsydoTheme { SettingsHome(SearchCore(), sectionsSample(), remember { Chrome() }, recoveryUnsaved = unsaved) { id, _ -> opened += id } } }
        assertEquals(1, texts("No recovery key is saved for your account yet. Without one, a forgotten password or passphrase means your tasks are gone."))
        rule.onNodeWithTag("settings-recovery-unsaved").performClick()
        assertEquals(listOf("privacy"), opened)
        unsaved = false
        rule.waitForIdle()
        assertEquals(0, count("settings-recovery-unsaved"))
    }

    // @feature:sync.start
    @Test
    fun anAccountsCardHasNoSync() {
        rule.setContent { EnsydoTheme { SettingsHome(SearchCore(), sectionsSample(), remember { Chrome() }, onStartSync = {}) { _, _ -> } } }
        assertEquals(1, count("settings-section-profile"))
        assertEquals(0, count("settings-start-sync"))
        assertEquals(0, texts("Only on this device"))
    }
}
