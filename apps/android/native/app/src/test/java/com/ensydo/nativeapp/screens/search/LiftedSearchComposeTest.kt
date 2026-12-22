package com.ensydo.nativeapp.screens.search

import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.FloatSearchContent
import com.ensydo.nativeapp.ui.SearchPick
import org.junit.Assert.assertEquals
import org.junit.Test

/** The lifted search with nothing typed: the recent searches and tasks when asked for (the bar trial), else only the field. */
class LiftedSearchComposeTest : NotesComposeTest() {
    private val dentist = RecentSearch(emptyList(), "dentist")
    private val recent = SearchModel(
        query = "",
        tasks = listOf(Hit(TaskRow("a", "Water the plants", false, "inbox"), emptyList(), null, 0)),
        hiddenTasks = 0,
        lists = emptyList(),
        tags = emptyList(),
        hiddenTags = 0,
        recent = true,
    )
    private val ran = mutableListOf<RecentSearch>()
    private val opened = mutableListOf<String>()

    private fun show(searches: List<RecentSearch>?) = rule.setContent {
        EnsydoTheme {
            FloatSearchContent(
                "",
                recent,
                emptyList(),
                SearchPick({ opened += it.id }, {}),
                onType = {},
                onPick = { "" },
                onUnpick = {},
                onRemember = {},
                onClose = {},
                animate = false,
                searches = searches,
                onSearch = { ran += it },
            )
        }
    }

    // @feature:search.recent
    @Test
    fun aRecentSearchTappedRunsAgainInTheField() {
        show(listOf(dentist))
        rule.onNodeWithText("dentist").performClick()
        assertEquals(listOf(dentist), ran)
        rule.onNodeWithTag("search-input").assertTextContains("dentist")
        rule.onNodeWithTag("search-recents").assertDoesNotExist()
    }

    @Test
    fun aRecentTaskTappedOpens() {
        show(emptyList())
        rule.onNodeWithText("Water the plants").performClick()
        rule.waitForIdle()
        assertEquals(listOf("a"), opened)
    }

    @Test
    fun withoutRecentsOnlyTheField() {
        show(null)
        rule.onNodeWithTag("search-recents").assertDoesNotExist()
    }
}
