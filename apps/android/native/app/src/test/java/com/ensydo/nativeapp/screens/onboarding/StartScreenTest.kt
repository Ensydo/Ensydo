package com.ensydo.nativeapp.screens.onboarding

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The first screen without an account (the web's): Get started (this device only), Sync my devices, Log in. */
class StartScreenTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()
    private val actions = StartActions(onStart = { taps += "start" }, onSync = { taps += "sync" }, onLogin = { taps += "login" }, onRestore = { taps += "restore" })

    // @feature:onboarding.start-choice
    // @feature:backup.restore
    @Test
    fun eachWayInHandsOnItsTap() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions) } }
        for (tag in listOf("start-go", "start-create", "start-login", "start-restore")) rule.onNodeWithTag(tag).performClick()
        assertEquals(listOf("start", "sync", "login", "restore"), taps)
    }

    // @feature:onboarding.local-mode
    @Test
    fun aStartUnderWayTakesNoSecondTapAndKeysMissingSaySo() {
        rule.setContent { EnsydoTheme { StartScreen(busy = true, error = "local_keys", actions = actions) } }
        rule.onNodeWithTag("start-go").assertIsNotEnabled()
        rule.onNodeWithTag("start-error").assertExists()
        rule.onNodeWithTag("start-go").performClick()
        assertEquals(emptyList<String>(), taps)
    }

    // Get started stays off until a local profile can be backed up, moved and deleted (VGdZPQAR):
    // Sync my devices is then the big button, and Log in is still there.
    // @feature:onboarding.start-choice
    @Test
    fun withoutGetStartedTheWaysWithAnAccountRemain() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions, local = false) } }
        assertEquals(0, rule.onAllNodesWithTag("start-go").fetchSemanticsNodes().size)
        for (tag in listOf("start-create", "start-login")) rule.onNodeWithTag(tag).performClick()
        assertEquals(listOf("sync", "login"), taps)
    }

    // A local profile kept here whose start failed: only opening it again, never a log-in that
    // would replace its key.
    // @feature:onboarding.local-mode
    @Test
    fun aKeptLocalProfileIsOnlyOpenedAgain() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = "local_keys", actions = actions, local = true, accounts = false) } }
        assertEquals(0, rule.onAllNodesWithTag("start-create").fetchSemanticsNodes().size)
        assertEquals(0, rule.onAllNodesWithTag("start-login").fetchSemanticsNodes().size)
        // Its Settings restore into it: no second profile beside it.
        assertEquals(0, rule.onAllNodesWithTag("start-restore").fetchSemanticsNodes().size)
        rule.onNodeWithTag("start-go").performClick()
        assertEquals(listOf("start"), taps)
    }

    // A session kept here that the Keystore couldn't read for now, a local profile's or an
    // account's: the start says so without calling it a local profile, and Get started tries again.
    // @feature:onboarding.local-mode
    @Test
    fun aKeptSessionThatDidntOpenSaysTryAgain() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = "device", actions = actions, local = true, accounts = false) } }
        rule.onNodeWithTag("start-error").assertTextEquals("This phone's secure storage didn't open just now. Try again: nothing kept here was changed.")
        rule.onNodeWithTag("start-go").performClick()
        assertEquals(listOf("start"), taps)
    }

    // Signed out, as on the web: the name and its tagline (on two lines) centred above, the buttons
    // at the foot, Sync my devices the big one and Log in under it.
    // @feature:onboarding.start-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun theButtonsSitAtTheFootUnderTheTagline() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions, local = false) } }
        val screen = rule.onNodeWithTag("start-screen").getBoundsInRoot()
        val line = rule.onNodeWithTag("start-tagline").getBoundsInRoot()
        val sync = rule.onNodeWithTag("start-create").getBoundsInRoot()
        val login = rule.onNodeWithTag("start-login").getBoundsInRoot()
        assertTrue("the tagline above the buttons", line.bottom < sync.top)
        assertTrue("Log in under Sync my devices", sync.bottom <= login.top)
        // At the foot: less room under Log in than between the tagline and the buttons.
        assertTrue("the buttons at the foot", screen.bottom - login.bottom < sync.top - line.bottom)
        val lines = mutableListOf<TextLayoutResult>()
        rule.onNodeWithTag("start-tagline").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(lines) }
        assertEquals(2, lines.single().lineCount)
    }
}
