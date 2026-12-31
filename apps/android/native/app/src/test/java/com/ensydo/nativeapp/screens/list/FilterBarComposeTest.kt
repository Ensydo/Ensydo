package com.ensydo.nativeapp.screens.list

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/** The filter bar's sheets: what a tap chooses (the core then picks the tasks). */
class FilterBarComposeTest : NotesComposeTest() {
    private var chosen = ListFilter()
    private val tags = mutableListOf<Boolean>()

    private fun show(model: ListModel = sampleFiltersList) {
        rule.setContent {
            EnsydoTheme {
                var filter by remember { mutableStateOf(ListFilter()) }
                FilterBar(model.chips, ChipTaps(filter, onFilter = { change -> filter = change(filter); chosen = filter }, onTags = { tags += it }))
            }
        }
    }

    private fun closeSheet() {
        rule.onNode(SemanticsMatcher.keyIsDefined(SemanticsActions.Dismiss)).performSemanticsAction(SemanticsActions.Dismiss)
        rule.waitForIdle()
    }

    // @feature:tags.filter
    @Test
    fun aTagTappedIsTakenInThenLeftOutAndAllLetsGo() {
        show()
        rule.onNodeWithTag("tag-filter").performScrollTo().performClick()
        rule.onAllNodesWithTag("tag-filter-row")[0].performClick()
        assertEquals(mapOf("home" to FilterPick.In), chosen.tags)
        rule.onNodeWithTag("filter-all").performClick()
        assertEquals(emptyMap<String, FilterPick>(), chosen.tags)
        // Each tap stays in the sheet; Done closes it.
        rule.onNodeWithTag("sheet-done").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("filter-all").assertDoesNotExist()
        assertEquals(listOf(true, false), tags)
    }

    /** The model has every tag only while the Tags sheet is open. */
    @Test
    fun theTagsSheetAsksForEveryTagWhileItsOpen() {
        show()
        rule.onNodeWithTag("assignee-filter").performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals(emptyList<Boolean>(), tags)
        closeSheet()
        rule.onNodeWithTag("tag-filter").performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals(listOf(true), tags)
        closeSheet()
        rule.waitForIdle()
        assertEquals(listOf(true, false), tags)
    }

    @Test
    fun aPersonTappedIsTakenIn() {
        show()
        rule.onNodeWithTag("assignee-filter").performScrollTo().performClick()
        rule.onAllNodesWithTag("assignee-filter-row")[1].performClick()
        assertEquals(mapOf("none" to FilterPick.In), chosen.assignees)
    }

    // @feature:views.kind-filter
    @Test
    fun theEyeHidesAKind() {
        show()
        rule.onNodeWithTag("kind-filter").performClick()
        rule.onAllNodesWithTag("kind-filter-eye")[1].performClick()
        assertEquals(setOf("note"), chosen.hiddenKinds)
    }

    /** A page without completed tasks shares its look with one where Completed is on (saved filters do): nothing to reset. */
    @Test
    fun resetShowsOnlyForWhatThePageOffers() {
        val some = sampleFiltersList.filters
        assertEquals(false, ChipBar(some, 0, DoneMode.Section, offersDone = false).filtered)
        assertEquals(true, ChipBar(some, 0, DoneMode.Section).filtered)
        assertEquals(false, ChipBar(some, 3, DoneMode.Off).filtered)
        assertEquals(true, ChipBar(some.copy(active = true), 0, DoneMode.Off, offersDone = false).filtered)
    }
}
