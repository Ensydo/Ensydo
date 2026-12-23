package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Share in a local profile (VGdZPQAR, the web's SyncNeededSheet): the list menu's Share… opens a
 * sheet that says sharing needs sync; Start syncing to share only once that flow is in the app
 * (`canStartSyncing`), and it goes there from `share`; Not now closes it.
 */
class SyncNeededComposeTest : NotesComposeTest() {
    /** The app's `ui.syncNeeded`, as HeaderMenu sets it in a local profile. */
    private var needed by mutableStateOf<String?>(null)
    private val started = mutableListOf<String>()

    private fun show(canStart: Boolean) = rule.setContent {
        EnsydoTheme {
            Column { ShareListRow { needed = "Together" } }
            SyncNeededHost(needed, canStart, onStart = { started += "share" }) { needed = null }
        }
    }

    // @feature:onboarding.local-mode
    @Test
    fun share_says_it_needs_sync() {
        show(canStart = true)
        rule.onNode(hasTestTag("list-menu-share") and inSight).performClick()
        rule.waitForIdle()
        rule.onNode(hasText("Share “Together”") and inSight).assertExists()
        rule.onNode(hasTestTag("sync-needed") and inSight).assertExists()
        rule.onNode(hasText("People you invite join free") and inSight).assertExists()
        rule.onNode(hasTestTag("sync-needed-go") and hasText("Start syncing to share") and inSight).performClick()
        rule.waitForIdle()
        assertEquals(listOf("share"), started)
        rule.onNodeWithTag("sync-needed").assertDoesNotExist()
    }

    // @feature:onboarding.local-mode
    @Test
    fun not_now_closes_it() {
        show(canStart = true)
        rule.onNode(hasTestTag("list-menu-share") and inSight).performClick()
        rule.waitForIdle()
        rule.onNode(hasTestTag("sync-needed-not-now") and inSight).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("sync-needed").assertDoesNotExist()
        assertEquals(emptyList<String>(), started)
    }

    // @feature:onboarding.local-mode
    @Test
    fun without_the_flow_it_only_says_why() {
        show(canStart = false)
        rule.onNode(hasTestTag("list-menu-share") and inSight).performClick()
        rule.waitForIdle()
        rule.onNode(hasTestTag("sync-needed") and inSight).assertExists()
        rule.onNodeWithTag("sync-needed-go").assertDoesNotExist()
        rule.onNode(hasTestTag("sync-needed-not-now") and inSight).assertExists()
    }
}
