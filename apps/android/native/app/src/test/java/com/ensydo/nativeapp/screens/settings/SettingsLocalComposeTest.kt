package com.ensydo.nativeapp.screens.settings

import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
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
}
