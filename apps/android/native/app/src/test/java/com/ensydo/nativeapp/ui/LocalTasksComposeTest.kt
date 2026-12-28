package com.ensydo.nativeapp.ui

import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.core.LocalCounts
import com.ensydo.nativeapp.core.LocalTasksAsk
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The question after a log-in: what its taps hand on, and Delete only once the word is typed. */
class LocalTasksComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()
    private val actions = LocalTasksActions({ taps += "add" }, { taps += "keep" }, { taps += "delete" }, { taps += "notNow" })

    private fun show(ask: LocalTasksAsk) = rule.setContent { EnsydoTheme { LocalTasksScreen(ask, "ada@example.com", actions) } }

    // @feature:sync.local-tasks-choice
    @Test
    fun addAndKeepAreOneTapAndDeleteWaitsForTheWord() {
        show(LocalTasksAsk(LocalCounts(2, emptyList(), 0, 0)))
        rule.onNodeWithTag("local-tasks-add").performClick()
        rule.onNodeWithTag("local-tasks-keep").performClick()
        rule.onNodeWithTag("local-tasks-delete").performClick()
        rule.onNodeWithTag("local-tasks-delete-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("local-tasks-delete-word", useUnmergedTree = true).performTextInput("delete ")
        rule.onNodeWithTag("local-tasks-delete-confirm").assertIsEnabled().performClick()
        assertEquals(listOf("add", "keep", "delete"), taps)
    }

    /** After an Add that waits for the network: Try again, or Not now (round 5, M1); no Keep or Delete. */
    // @feature:sync.local-tasks-choice
    @Test
    fun afterAnAddThatWaitsForTheNetworkTryAgainOrNotNow() {
        show(LocalTasksAsk(LocalCounts(2, emptyList(), 0, 0), error = "unreachable", retry = true))
        rule.onNodeWithTag("local-tasks-error").assertExists()
        rule.onNodeWithTag("local-tasks-keep").assertDoesNotExist()
        rule.onNodeWithTag("local-tasks-delete").assertDoesNotExist()
        rule.onNode(hasTestTag("local-tasks-add") and inSight).performClick()
        rule.onNode(hasTestTag("local-tasks-not-now") and inSight).performClick()
        assertEquals(listOf("add", "notNow"), taps)
    }

    /** An Add that failed otherwise (or left some out): Keep and Delete too, not only Try again (review M2). */
    // @feature:sync.local-tasks-choice
    @Test
    fun afterAnAddThatCantGoOnKeepAndDeleteToo() {
        show(LocalTasksAsk(LocalCounts(2, emptyList(), 0, 0), error = "skipped", retry = true))
        rule.onNodeWithTag("local-tasks-error").assertExists()
        rule.onNodeWithTag("local-tasks-keep").performClick()
        rule.onNodeWithTag("local-tasks-delete").assertExists()
        rule.onNodeWithTag("local-tasks-add").performClick()
        assertEquals(listOf("keep", "add"), taps)
    }

    /** While Start syncing packs the profile and clears its store, nothing under it takes a tap (round 4, M-c). */
    // @feature:sync.start
    @Test
    fun whileTheTasksMoveNothingUnderTakesATap() {
        rule.setContent {
            EnsydoTheme {
                // Its spinner still: an endless one never lets the test settle.
                androidx.compose.runtime.CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                    Box {
                        PrimaryButton("Add", "under", onClick = { taps += "under" })
                        LocalMovingScreen()
                    }
                }
            }
        }
        rule.onNodeWithTag("local-moving").assertExists()
        rule.onNodeWithTag("under").performClick()
        assertEquals(emptyList<String>(), taps)
    }

    /**
     * The question covers the app: nothing under it takes a tap, and Back never reaches it. Back is
     * Not now where that's offered, else nothing (round 5, M2).
     */
    // @feature:sync.local-tasks-choice
    @Test
    fun theQuestionTakesEveryTapAndBack() {
        var ask by androidx.compose.runtime.mutableStateOf(LocalTasksAsk(LocalCounts(2, emptyList(), 0, 0)))
        var backs: OnBackPressedDispatcher? = null
        var under = 0
        rule.setContent {
            backs = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            // What's under it: Back there counts too.
            androidx.activity.compose.BackHandler { under++ }
            EnsydoTheme {
                Box {
                    PrimaryButton("Add", "under", onClick = { taps += "under" })
                    LocalTasksScreen(ask, "ada@example.com", actions)
                }
            }
        }
        rule.onNode(hasTestTag("under")).performClick()
        rule.runOnIdle { backs!!.onBackPressed() }
        assertEquals(emptyList<String>(), taps)
        assertEquals(0, under)
        rule.runOnIdle { ask = LocalTasksAsk(LocalCounts(2, emptyList(), 0, 0), error = "unreachable", retry = true) }
        rule.runOnIdle { backs!!.onBackPressed() }
        assertEquals(listOf("notNow"), taps)
        assertEquals(0, under)
    }

    @Test
    fun theWordIsTypedInAnyCase() {
        assertTrue(wordTyped(" Delete ", "DELETE"))
        assertTrue(wordTyped("löschen", "LÖSCHEN"))
    }

    /** An account not all here after a sync that got through: said as what it is, not "offline" (round 6, L-f). */
    // @feature:sync.local-tasks-choice
    @Test
    fun anAccountStillOnItsWaySaysSo() {
        show(LocalTasksAsk(LocalCounts(2, emptyList(), 0, 0), error = com.ensydo.nativeapp.core.NOT_PULLED, retry = true))
        rule.onNodeWithTag("local-tasks-error").assertTextEquals("Still fetching your account… Your tasks stay on this phone: try again in a moment.")
        rule.onNode(hasTestTag("local-tasks-add") and inSight).performClick()
        assertEquals(listOf("add"), taps)
    }

    /** Start syncing with comments not sent: asked first, Continue or Cancel (round 6, L-b). */
    // @feature:sync.start
    @Test
    fun unsentCommentsAreAskedAboutFirst() {
        rule.setContent { EnsydoTheme { UnsentCommentsDialog(2, onContinue = { taps += "continue" }, onCancel = { taps += "cancel" }) } }
        rule.onNodeWithText("2 unsent comments will be lost.").assertExists()
        rule.onNode(hasTestTag("unsent-comments-continue") and inSight).performClick()
        rule.onNode(hasTestTag("unsent-comments-cancel") and inSight).performClick()
        rule.waitForIdle() // The sheet has ridden down.
        assertEquals(listOf("continue", "cancel"), taps)
    }
}
