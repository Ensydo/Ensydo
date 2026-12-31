package com.ensydo.nativeapp.lock

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The lock's rows in Settings › Privacy. */
// @feature:settings.app-lock
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w412dp-h915dp")
class LockComposeTest : NotesComposeTest() {
    private val asked = mutableListOf<LockSetting?>()
    private var state by mutableStateOf(LockState(secure = true))

    private fun show() = rule.setContent { EnsydoTheme { LockGroup(state, { asked += it }, screenshots = true) } }

    @Test
    fun offIsOneSwitchAndOnHasTheTimeAndTheTasks() {
        show()
        rule.onNodeWithTag("settings-app-lock").assertIsOff().performClick()
        rule.onNodeWithTag("settings-app-lock-after").assertDoesNotExist()
        // Not ahead of what was kept.
        rule.onNodeWithTag("settings-app-lock").assertIsOff()
        state = state.copy(setting = LockSetting())
        rule.onNodeWithTag("settings-app-lock").assertIsOn()
        rule.onNodeWithTag("settings-app-lock-shows").assertIsOff().performClick()
        rule.onNodeWithTag("settings-app-lock-after").performClick()
        rule.onNodeWithText("After 5 minutes").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("settings-app-lock").performClick()
        rule.waitForIdle()
        assertEquals(listOf(LockSetting(), LockSetting(showsTasks = true), LockSetting(LockAfter.FiveMinutes), null), asked)
    }

    @Test
    fun aPhoneWithoutAScreenLockCantSwitchItOnButOff() {
        state = LockState(secure = false)
        show()
        rule.onNodeWithTag("settings-app-lock").assertIsNotEnabled()
        rule.onNodeWithText("This phone has no screen lock.", substring = true).assertExists()
        state = LockState(LockSetting(), secure = false)
        rule.onNodeWithTag("settings-app-lock").assertIsEnabled()
        rule.onNodeWithText("Paused", substring = true).assertExists()
    }

    @Test
    fun whatCouldntBeKeptIsSaid() {
        state = LockState(secure = true, failed = true)
        show()
        rule.onNodeWithTag("settings-app-lock-failed").assertExists()
    }
}
