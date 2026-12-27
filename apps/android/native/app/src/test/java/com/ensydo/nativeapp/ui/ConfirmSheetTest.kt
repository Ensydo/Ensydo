package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.InputModeManager
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test

/** The app's one question sheet: its answers, and a [HeldSheet]'s last value on its way down (HSqwpl8L). */
@OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
class ConfirmSheetTest : NotesComposeTest() {
    @Test
    fun cancelIsHeardOnceAndTheMainButtonAtOnce() {
        val said = mutableListOf<String>()
        var open by mutableStateOf(true)
        rule.setContent {
            EnsydoTheme {
                if (open) {
                    ConfirmSheet(
                        "ask", "Sure?", "It goes.", "Go", onConfirm = { said += "yes" },
                        onCancel = {
                            said += "no"
                            open = false
                        },
                        other = OtherAnswer("Keep", "ask-keep") { said += "keep" },
                    )
                }
            }
        }
        rule.onNodeWithTag("ask-confirm").performClick()
        rule.onNodeWithTag("ask-keep").performClick()
        assertEquals(listOf("yes", "keep"), said)
        rule.onNodeWithTag("ask-cancel").performClick()
        rule.waitForIdle()
        assertEquals(listOf("yes", "keep", "no"), said)
        rule.onNodeWithTag("ask-dialog").assertDoesNotExist()
    }

    @Test
    fun whileItsAnswerIsOnItsWayNothingCanBeTapped() {
        rule.setContent { EnsydoTheme { ConfirmSheet("ask", "Sure?", null, "Go", onConfirm = {}, onCancel = {}, busy = true) } }
        rule.onNodeWithTag("ask-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("ask-cancel").assertIsNotEnabled()
    }

    @Test
    fun aHeldSheetShowsItsLastValueUntilItsGone() {
        var name by mutableStateOf<String?>("Garden")
        val drawn = mutableSetOf<String>()
        rule.setContent {
            EnsydoTheme {
                HeldSheet(name, onDismiss = { name = null }) {
                    drawn += it
                    SheetHead(it, tag = "head")
                }
            }
        }
        rule.onNodeWithTag("head").assertExists()
        rule.runOnIdle { name = null }
        rule.waitForIdle()
        rule.onNodeWithTag("head").assertDoesNotExist()
        assertEquals(setOf("Garden"), drawn)
    }

    @Test
    fun onItsWayDownARowTakesNoKeyAndIsHiddenFromTalkBack() {
        var name by mutableStateOf<String?>("Garden")
        var picked = 0
        val focus = FocusRequester()
        lateinit var keys: InputModeManager
        rule.setContent {
            EnsydoTheme {
                HeldSheet(name, onDismiss = { name = null }) {
                    keys = LocalInputModeManager.current
                    PressBox(onClick = { picked++; name = null }, Modifier.focusRequester(focus).testTag("row"), shape = RectangleShape) { androidx.compose.material3.Text(it) }
                }
            }
        }
        rule.runOnIdle {
            keys.requestInputMode(InputMode.Keyboard)
            focus.requestFocus()
        }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        val row = rule.onNodeWithTag("row", useUnmergedTree = true)
        row.performKeyInput { pressKey(Key.Enter) }
        repeat(3) { rule.mainClock.advanceTimeByFrame() }
        assertEquals(1, picked)
        // Still there, riding down.
        row.assertExists()
        rule.onNodeWithTag("row").assertDoesNotExist()
        row.performKeyInput { pressKey(Key.Enter) }
        repeat(3) { rule.mainClock.advanceTimeByFrame() }
        assertEquals(1, picked)
        rule.mainClock.autoAdvance = true
    }
}
