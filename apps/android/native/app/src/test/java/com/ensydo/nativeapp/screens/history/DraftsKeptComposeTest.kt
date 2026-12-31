package com.ensydo.nativeapp.screens.history

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.UndoHost
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A new draft's note (the web's drafts.svelte.ts `#tell`): told once it's stayed a draft a moment,
 * not for those there at the start, with Show, which opens History › Drafts at it, lit up.
 */
class DraftsKeptComposeTest : NotesComposeTest() {
    private val a = KeptDraft("a", "Old one", false)
    private val b = KeptDraft("b", "Plan the trip", false)
    private val c = KeptDraft("c", "Report", true)

    // @feature:tasks.unsaved-drafts
    @Test
    fun aNewDraftIsToldOnceItStayedOneButNotThoseThereAtTheStart() {
        val told = mutableListOf<String>()
        var kept by mutableStateOf<List<KeptDraft>?>(null)
        rule.mainClock.autoAdvance = false
        rule.setContent { TellKeptDrafts(kept) { told += it.id } }
        fun read(now: List<KeptDraft>, then: Long) {
            kept = now
            Snapshot.sendApplyNotifications()
            rule.mainClock.advanceTimeByFrame()
            rule.mainClock.advanceTimeBy(then)
        }
        read(listOf(a), DRAFT_TELL_AFTER_MS * 2)
        assertEquals(emptyList<String>(), told)

        // A moved task's changes: kept, and brought over to its copy within the same sync.
        read(listOf(c, a), 500)
        read(listOf(a), DRAFT_TELL_AFTER_MS * 2)
        assertEquals(emptyList<String>(), told)

        // A draft that stays: told once it stayed one, though another sync changed the list meanwhile.
        read(listOf(b, a), 500)
        read(listOf(b, a.copy(title = "Old one, renamed")), 500)
        assertEquals(emptyList<String>(), told)
        rule.mainClock.advanceTimeBy(DRAFT_TELL_AFTER_MS)
        assertEquals(listOf("b"), told)
    }

    // @feature:tasks.unsaved-drafts
    @Test
    fun theNoteSaysWhatHappenedAndItsShowOpensTheDraft() {
        val shown = mutableListOf<String>()
        val undone = mutableListOf<Long>()
        var toast by mutableStateOf(draftKeptToast(c))
        rule.setContent {
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(toast, onUndo = { undone += it.undo }, onGone = {}, onShow = { shown += it.task }) } }
        }
        rule.onNodeWithText("Your changes to \"Report\" were kept: it was moved to a list you can't edit").assertExists()
        rule.onNodeWithTag("undo-toast-undo").assertDoesNotExist()
        rule.onNodeWithTag("undo-toast-show").performClick()
        rule.waitForIdle()
        assertEquals(listOf("c"), shown)
        assertEquals(emptyList<Long>(), undone)

        toast = draftKeptToast(KeptDraft("d", "", false))
        rule.onNodeWithText("Your changes to \"Untitled\" were kept: it was deleted on another device").assertExists()

        toast = draftKeptToast(KeptDraft("e", "Stretch", false, gone = true))
        rule.onNodeWithText("Your changes to \"Stretch\" were kept: you no longer have its list").assertExists()

        toast = draftKeptToast(KeptDraft("f", "Run", false, lost = true))
        rule.onNodeWithText("Your changes to \"Run\" were kept: it's gone").assertExists()
    }

    // @feature:tasks.unsaved-drafts
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun showScrollsToTheDraftAndLightsItUp() {
        val row = sampleDrafts.drafts.first()
        val many = DraftsModel("inbox", List(30) { row.copy(id = "d$it", title = "Draft $it") })
        val ui = Chrome().apply { revealDraft = "d29" }
        rule.setContent {
            EnsydoTheme { DraftsContent(ScreenState.Ready(many), ui, rememberLazyListState(), { _, _ -> }, {}) }
        }
        await { ui.revealDraft == null }
        rule.onNode(hasTestTag("draft-d29") and inSight).assertIsDisplayed()
        assertEquals("d29", ui.flash?.first)
        assertNull(ui.revealDraft)
    }
}
