package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test

/** The app's one question sheet: its answers, and a [HeldSheet]'s last value on its way down (HSqwpl8L). */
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
}
