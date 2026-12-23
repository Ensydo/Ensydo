package com.ensydo.nativeapp.screens.list

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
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
}
