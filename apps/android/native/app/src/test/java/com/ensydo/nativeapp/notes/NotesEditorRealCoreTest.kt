package com.ensydo.nativeapp.notes

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.text.TextRange
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * Typing into the editor on the real core (the Rust library on the JVM: `-PrustLib=crates/target/debug`
 * after `crates/dev/core-kotlin.sh` or `cargo build -p ensydo-core-uniffi`; skipped without it).
 */
@OptIn(ExperimentalTestApi::class)
class NotesEditorRealCoreTest : NotesComposeTest() {
    private val heard = mutableListOf<String>()

    private fun show(markdown: String) {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)
        rule.setContent { EnsydoTheme { NotesEditor(markdown, { heard += it }) } }
        await { count("notes-row-0") > 0 }
    }

    private fun settle(count: Int) = await { heard.size >= count }

    @Test
    fun typingEnterAndTickingAChecklistRowWritesTheWebsMarkdown() {
        show("- [ ] milk")
        // Opening alone writes nothing.
        rule.waitForIdle()
        assertEquals(emptyList<String>(), heard)

        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(5))
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        settle(1)
        assertEquals("- [ ] milk!\n\n", heard.last())

        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.Enter) }
        settle(2)
        assertEquals("- [ ] milk!\n- [ ] \n\n", heard.last())
        // The caret went to the new row: typing goes there.
        await { count("notes-row-1") > 0 }
        rule.onNodeWithTag("notes-row-1").performTextInput("eggs")
        settle(3)
        assertEquals("- [ ] milk!\n- [ ] eggs\n\n", heard.last())

        rule.onNodeWithTag("notes-check-1").performClick()
        settle(4)
        assertEquals("- [ ] milk!\n- [x] eggs\n\n", heard.last())
    }

    // The core finds the links to the signed-in server's tasks; a tap on one opens that task.
    // @feature:tasks.task-links
    @Test
    fun aLinkToATaskOfTheServerIsAChipThatOpensTheTask() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)
        val opened = mutableListOf<String>()
        val tasks = mapOf("Tr1pPl4n" to LinkedTask("Tr1pPl4n", "task-1", "Plan the route", false))
        val md = "https://app.ensydo.com/t/Tr1pPl4n\n\n[a site](https://example.com/)"
        rule.setContent {
            EnsydoTheme {
                NotesEditor(
                    md, {}, core = UniffiNotesCore("https://app.ensydo.com"),
                    links = NoteLinkContext(tasks, openTask = { opened += "task:$it" }, openUrl = { opened += "url:$it" }),
                )
            }
        }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTouchInput { click(Offset(16f, centerY)) }
        rule.waitForIdle()
        rule.onNodeWithTag("link-menu-open").performClick()
        rule.waitForIdle()
        assertEquals(listOf("task:task-1"), opened)
        // The site is a link like any other.
        rule.onNodeWithTag("notes-row-1").performTouchInput { click(Offset(16f, centerY)) }
        rule.waitForIdle()
        rule.onNodeWithTag("link-menu-open").performClick()
        rule.waitForIdle()
        assertEquals(listOf("task:task-1", "url:https://example.com/"), opened)
    }

    // A link to one of the server's lists opens that list in the app, as the web's does, not the browser.
    // @feature:tasks.task-links
    @Test
    fun aLinkToAListOfTheServerOpensTheList() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)
        val opened = mutableListOf<String>()
        val md = "[groceries](https://app.ensydo.com/l/L1stC0de)"
        rule.setContent {
            EnsydoTheme {
                NotesEditor(
                    md, {}, core = UniffiNotesCore("https://app.ensydo.com"),
                    links = NoteLinkContext(
                        lists = mapOf("L1stC0de" to "list-1"),
                        openUrl = { opened += "url:$it" },
                        openList = { opened += "list:$it" },
                    ),
                )
            }
        }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTouchInput { click(Offset(16f, centerY)) }
        rule.waitForIdle()
        rule.onNodeWithTag("link-menu-open").performClick()
        rule.waitForIdle()
        assertEquals(listOf("list:list-1"), opened)
    }

    @Test
    fun anInputRuleRunsAsTheWebsDoes() {
        show("")
        rule.onNodeWithTag("notes-row-0").performTextInput("#")
        rule.onNodeWithTag("notes-row-0").performTextInput(" ")
        rule.onNodeWithTag("notes-row-0").performTextInput("Title")
        settle(3)
        assertEquals("# Title\n\n", heard.last())
    }

    // Tab goes to the next cell with its text selected, and Tab in the last cell adds a row, as on the web.
    // @feature:tasks.description
    @Test
    fun tabMovesBetweenTheCellsOfATableAndAddsARow() {
        show("| a | b |\n| --- | --- |\n| c | d |")
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(2))
        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.Tab) }
        await { count("notes-row-1") > 0 }
        // The next cell's text ("b") is selected.
        await {
            rule.onNodeWithTag("notes-row-1").fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.TextSelectionRange] == TextRange(1, 2)
        }
        rule.onNodeWithTag("notes-row-1").assertIsFocused()
        rule.onNodeWithTag("notes-row-3").performTextInputSelection(TextRange(2))
        rule.onNodeWithTag("notes-row-3").performKeyInput { pressKey(Key.Tab) }
        await { count("notes-row-5") > 0 }
        assertEquals(6, listOf(0, 1, 2, 3, 4, 5).count { count("notes-row-$it") > 0 })
    }

    // Enter in a code block is a new line in it, not a new block.
    // @feature:tasks.description
    @Test
    fun enterInACodeBlockMakesANewLine() {
        show("```\nlet a = 1;\n```")
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(11))
        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.Enter) }
        settle(1)
        assertEquals("```\nlet a = 1;\n\n```\n\n", heard.last())
    }

    // The link menu's Remove and Save go through the core's edits (setLink, unlink) and write the web's Markdown.
    // @feature:tasks.task-links
    @Test
    fun theLinkMenuChangesAndRemovesALink() {
        show("[the docs](https://example.com/docs) now")
        rule.onNodeWithTag("notes-row-0").performTouchInput { click(Offset(16f, centerY)) }
        rule.waitForIdle()
        rule.onNodeWithTag("link-menu-edit").performClick()
        rule.onNodeWithTag("link-menu-url").performTextReplacement("example.org/guide")
        rule.onNodeWithTag("link-menu-save").performClick()
        settle(1)
        assertEquals("[the docs](https://example.org/guide) now", heard.last().trimEnd())
        rule.onNodeWithTag("notes-row-0").performTouchInput { click(Offset(16f, centerY)) }
        rule.waitForIdle()
        rule.onNodeWithTag("link-menu-remove").performClick()
        settle(2)
        assertEquals("the docs now", heard.last().trimEnd())
    }
}
