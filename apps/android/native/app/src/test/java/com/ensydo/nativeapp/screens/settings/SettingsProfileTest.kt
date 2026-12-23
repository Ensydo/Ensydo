package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.account.SafetyCodeSection
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** Settings › Profile: the name, and the safety code where the share sheet's hint says it is (as on the web). */
@Config(qualifiers = "w412dp-h600dp-xxhdpi")
class SettingsProfileTest : NotesComposeTest() {
    private var asked = 0

    private fun show(account: Boolean = true) = rule.setContent {
        EnsydoTheme {
            SettingsContent(
                Appearance(),
                SettingsModel(profileName = "Alice"),
                remember { Chrome() },
                {},
                page = "profile",
                onProfileName = {},
                safetyCode = if (account) ({ SafetyCodeSection("d1db 3b5d 5fda 7e21 285e 6501 646b 00e8") { asked++ } }) else null,
            )
        }
    }

    // @feature:account.safety-code
    @Test
    fun mySafetyCodeIsUnderMyName() {
        show()
        rule.onNodeWithTag("profile-name").assertIsDisplayed()
        rule.onNodeWithText("Your safety code").assertIsDisplayed()
        rule.onNodeWithText("d1db 3b5d 5fda 7e21 285e 6501 646b 00e8").assertIsDisplayed()
        rule.runOnIdle { assertEquals("asks the core for it", 1, asked) }
        rule.onRoot().captureRoboImage("screenshots/settings-profile-light.png")
    }

    // @feature:account.safety-code
    @Test
    fun aLocalProfileHasNoSafetyCode() {
        show(account = false)
        rule.onNodeWithTag("my-fingerprint").assertDoesNotExist()
    }
}
