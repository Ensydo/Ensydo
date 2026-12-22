package com.ensydo.nativeapp.screens.onboarding

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/** The first start: Get started (this device only), Sync my devices, Log in. */
class StartScreenTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()
    private val actions = StartActions(onStart = { taps += "start" }, onSync = { taps += "sync" }, onLogin = { taps += "login" })

    // @feature:onboarding.start-choice
    @Test
    fun eachWayInHandsOnItsTap() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions) } }
        for (tag in listOf("start-go", "start-create", "start-login")) rule.onNodeWithTag(tag).performClick()
        assertEquals(listOf("start", "sync", "login"), taps)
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
}
