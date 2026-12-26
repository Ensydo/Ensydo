package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Test

/** A share that waits: the app says it isn't saved yet, and what to do. */
class ShareWaitingTest : NotesComposeTest() {
    // @feature:capture.share-target
    @Test
    fun aWaitingShareSaysItIsntSavedYet() {
        var waiting by mutableIntStateOf(1)
        var ready by mutableStateOf(false)
        var kept by mutableStateOf(false)
        rule.mainClock.autoAdvance = false
        rule.setContent { EnsydoTheme { Box { ShareWaiting(waiting, ready, kept) } } }
        rule.mainClock.advanceTimeBy(500)
        // A share saved right away shows nothing.
        rule.onNodeWithTag("share-waiting").assertDoesNotExist()
        rule.mainClock.advanceTimeBy(1_000)
        rule.onNodeWithTag("share-waiting").assertIsDisplayed()
        rule.onNodeWithText("log in to save it", substring = true).assertIsDisplayed()
        // Unlocked, and no Inbox yet.
        rule.mainClock.autoAdvance = true
        rule.runOnIdle { ready = true }
        rule.onNodeWithText("until your Inbox is ready", substring = true).assertIsDisplayed()
        // On the device: closing the app loses nothing.
        rule.onNodeWithText("share it again", substring = true).assertIsDisplayed()
        rule.runOnIdle { kept = true }
        rule.onNodeWithText("share it again", substring = true).assertDoesNotExist()
        rule.onNodeWithText("as soon as your Inbox is ready", substring = true).assertIsDisplayed()
        rule.runOnIdle { waiting = 0 }
        rule.onNodeWithTag("share-waiting").assertDoesNotExist()
    }
}
