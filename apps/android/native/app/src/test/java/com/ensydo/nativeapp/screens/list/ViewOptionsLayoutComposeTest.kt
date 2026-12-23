package com.ensydo.nativeapp.screens.list

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/** View options' first choice: a list shown as a list or as a board. */
class ViewOptionsLayoutComposeTest : NotesComposeTest() {
    private val asked = mutableListOf<String>()

    // @feature:views.layout-switch
    @Test
    fun aListBecomesABoardAndAListAgain() {
        rule.setContent {
            EnsydoTheme {
                var board by remember { mutableStateOf(false) }
                ViewOptionsCard(sampleFiltersList.options, {}, {}, {}, board = board, onLayout = { asked += it; board = it == "board" })
            }
        }
        rule.onNodeWithText("Board").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("List").performClick()
        rule.waitForIdle()
        assertEquals(listOf("board", "list"), asked)
    }

    // Views the core gives no layout (Today, a tag) don't offer the choice.
    @Test
    fun withoutALayoutToChooseThereIsNoSwitch() {
        rule.setContent { EnsydoTheme { ViewOptionsCard(sampleFiltersList.options, {}, {}, {}) } }
        rule.onAllNodesWithTag("view-layout").fetchSemanticsNodes().let { assertEquals(0, it.size) }
        rule.onNodeWithTag("view-card-options").assertExists()
    }

    // @feature:notes.notebook
    @Test
    fun aListBecomesANotebook() {
        rule.setContent {
            EnsydoTheme {
                var book by remember { mutableStateOf(false) }
                ViewOptionsCard(sampleFiltersList.options, {}, {}, {}, notebook = book, onLayout = { asked += it; book = it == "notebook" })
            }
        }
        rule.onAllNodes(hasText("Notebook") and inSight)[0].performClick()
        rule.waitForIdle()
        rule.onAllNodes(hasText("List") and inSight)[0].performClick()
        rule.waitForIdle()
        assertEquals(listOf("notebook", "list"), asked)
    }

    // A board's tasks as cards, and what they show below their title: each part on its own.
    // @feature:board.cards @feature:views.options
    @Test
    fun aBoardChoosesItsCardsAndWhatTheyShow() {
        val views = mutableListOf<ViewConfig>()
        rule.setContent {
            EnsydoTheme {
                var o by remember { mutableStateOf(sampleFiltersList.options) }
                ViewOptionsCard(o, { views += it; o = o.copy(view = it) }, {}, {}, moreOpen = true, board = true)
            }
        }
        rule.onAllNodes(hasTestTag("view-cards") and inSight)[0].performClick()
        rule.waitForIdle()
        assertEquals(true, views.last().cards)
        rule.onNodeWithTag("view-card-shows-date").assertIsOn().performClick()
        rule.waitForIdle()
        assertEquals(listOf("tags", "people", "counts"), views.last().card)
        rule.onNodeWithTag("view-card-shows-date").assertIsOff()
        rule.onNodeWithTag("view-card-shows-counts").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("view-card-shows-date").performClick()
        rule.waitForIdle()
        // In the menu's order, whatever was tapped first.
        assertEquals(listOf("date", "tags", "people"), views.last().card)
    }

    // A list has no cards to choose.
    @Test
    fun aListOffersNoCards() {
        rule.setContent { EnsydoTheme { ViewOptionsCard(sampleFiltersList.options, {}, {}, {}, moreOpen = true) } }
        rule.onNodeWithTag("view-cards").assertDoesNotExist()
        rule.onNodeWithTag("view-card-shows").assertDoesNotExist()
    }
}
