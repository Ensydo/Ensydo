package com.ensydo.nativeapp.screens.search

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performScrollToKey
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.FloatSearchContent
import com.ensydo.nativeapp.ui.SearchPick
import org.junit.Assert.assertEquals
import org.junit.Test

/** Search's commands (the web's command palette): typed, the few that match; after `>`, all of them; a tap runs one. */
class CommandPaletteComposeTest : NotesComposeTest() {
    // What the core answers while nothing it has matches.
    private val nothing = SearchModel(query = "", tasks = emptyList(), hiddenTasks = 0, lists = emptyList(), tags = emptyList(), hiddenTags = 0, recent = true)
    private val ran = mutableListOf<String>()
    private val sent = mutableListOf<String>()

    // (The core's matcher in Kotlin: every word's letters in order in the label, any case.)
    private val match = TextMatch { query, title, _ ->
        query.lowercase().split(' ').filter { it.isNotEmpty() }.all { w ->
            var at = 0
            w.all { ch -> title.lowercase().indexOf(ch, at).let { i -> if (i < 0) false else { at = i + 1; true } } }
        }
    }

    private fun show() = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalTextMatch provides match) {
                FloatSearchContent(
                    "",
                    nothing,
                    emptyList(),
                    SearchPick({}, {}, onGo = { ran += "go ${it.value}" }, onNewTask = { ran += "new task" }, onSettings = { ran += "settings" }),
                    onType = { sent += it },
                    onPick = { "" },
                    onUnpick = {},
                    onRemember = {},
                    onClose = {},
                    animate = false,
                )
            }
        }
    }

    private fun shown(id: String) = rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("search-command-$id")).fetchSemanticsNodes().isNotEmpty() }

    // @feature:views.command-palette
    @Test
    fun aCommandTypedGoesThere() {
        show()
        rule.onNodeWithTag("search-input").performTextInput("go tod")
        shown("go-today")
        // Only what matches.
        rule.onNodeWithTag("search-command-settings").assertDoesNotExist()
        rule.onNodeWithTag("search-command-go-today").performClick()
        rule.waitForIdle()
        assertEquals(listOf("go today"), ran)
    }

    // @feature:views.command-palette
    @Test
    fun aLeadingAngleListsEveryCommand() {
        show()
        rule.onNodeWithTag("search-input").performTextInput(">")
        shown("new-task")
        // (Nothing for the core to search.)
        assertEquals(listOf(""), sent)
        // Every one, scrolled to in the results' list.
        val list = rule.onNode(hasScrollAction() and hasAnyAncestor(hasTestTag("search-results")))
        COMMAND_PLACES.forEach { list.performScrollToKey("command:go-${it.value}") }
        list.performScrollToKey("command:settings")
        rule.onNodeWithTag("search-command-settings").performClick()
        rule.waitForIdle()
        assertEquals(listOf("settings"), ran)
    }

    // @feature:views.command-palette
    @Test
    fun whatMatchesNoCommandShowsNone() {
        show()
        rule.onNodeWithTag("search-input").performTextInput("new")
        shown("new-task")
        rule.onNodeWithTag("search-input").performTextReplacement("qqqzz")
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("search-command-new-task")).fetchSemanticsNodes().isEmpty() }
        rule.onNodeWithTag("search-results").assertDoesNotExist()
    }
}
