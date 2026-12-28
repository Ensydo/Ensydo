package com.ensydo.nativeapp.notes

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.isSelected
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.performMultiModalInput
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.withKeyDown
import androidx.compose.ui.text.TextRange
import com.ensydo.nativeapp.screens.list.ListNotes
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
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

    private fun text(tag: String) =
        rule.onNodeWithTag(tag).fetchSemanticsNode().config[SemanticsProperties.EditableText].text.removePrefix(SENTINEL.toString())

    @Test
    fun typingEnterAndTickingAChecklistRowWritesTheWebsMarkdown() {
        show("- [ ] milk")
        // Opening alone writes nothing.
        rule.waitForIdle()
        assertEquals(emptyList<String>(), heard)

        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(5))
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        settle(1)
        assertEquals("- [ ] milk!", heard.last())

        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.Enter) }
        settle(2)
        assertEquals("- [ ] milk!\n- [ ] ", heard.last())
        // The caret went to the new row: typing goes there.
        await { count("notes-row-1") > 0 }
        rule.onNodeWithTag("notes-row-1").performTextInput("eggs")
        settle(3)
        assertEquals("- [ ] milk!\n- [ ] eggs", heard.last())

        rule.onNodeWithTag("notes-check-1").performClick()
        settle(4)
        assertEquals("- [ ] milk!\n- [x] eggs", heard.last())
    }

    private fun ctrl(key: Key) = rule.onNodeWithTag("notes-row-0").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(key) } }

    // @feature:tasks.description
    @Test
    fun ctrlBAndItsKindMarkTheSelectedTextAndWhatIsTypedNext() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)
        show("buy milk")
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(5, 9))
        ctrl(Key.B)
        await { heard.lastOrNull() == "buy **milk**" }
        // The words stay selected: again takes it off, as the web's does.
        ctrl(Key.B)
        await { heard.last() == "buy milk" }
        ctrl(Key.E)
        await { heard.last() == "buy `milk`" }
        ctrl(Key.E)
        await { heard.last() == "buy milk" }
        // At a caret: for what is typed next, until the caret goes elsewhere.
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(9))
        ctrl(Key.I)
        rule.onNodeWithTag("notes-row-0").performTextInput("y")
        await { heard.last() == "buy milk*y*" }
        ctrl(Key.I)
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(4))
        rule.onNodeWithTag("notes-row-0").performTextInput("s")
        await { heard.last() == "buys milk*y*" }
        assertEquals("buys milky", text("notes-row-0"))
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

    // @feature:tasks.task-links @feature:notes.list-description
    @Test
    fun aListsDescriptionOpensItsLinksInTheApp() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)
        val opened = mutableListOf<String>()
        val linked = mapOf("Tr1pPl4n" to LinkedTask("Tr1pPl4n", "task-1", "Plan the route", false, "list-1"))
        val md = "https://app.ensydo.com/t/Tr1pPl4n\n\n[the list](https://app.ensydo.com/l/Ab12Cd34)"
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalNoteLinks provides NoteLinkContext(openApp = { opened += "app:$it" })) {
                    ListNotes("l1", md, 0L, { _, _ -> }, UniffiNotesCore("https://app.ensydo.com"), linked) { opened += "task:${it.id} in ${it.listId}" }
                }
            }
        }
        await { count("notes-row-1") > 0 }
        for (row in 0..1) {
            rule.onNodeWithTag("notes-row-$row").performTouchInput { click(Offset(16f, centerY)) }
            rule.waitForIdle()
            rule.onNodeWithTag("link-menu-open").performClick()
            rule.waitForIdle()
        }
        assertEquals(listOf("task:task-1 in list-1", "app:https://app.ensydo.com/l/Ab12Cd34"), opened)
    }

    @Test
    fun anInputRuleRunsAsTheWebsDoes() {
        show("")
        rule.onNodeWithTag("notes-row-0").performTextInput("#")
        rule.onNodeWithTag("notes-row-0").performTextInput(" ")
        rule.onNodeWithTag("notes-row-0").performTextInput("Title")
        // (Not a count: an answer that a newer keystroke has overtaken isn't heard.)
        await { heard.lastOrNull() == "# Title" }
    }

    // Backspace right after an input rule undoes it, as on the web: the text as typed, the rule not run.
    // @feature:tasks.description
    @Test
    fun backspaceRightAfterABoldShortcutUndoesIt() {
        show("")
        "**a**".forEachIndexed { i, c ->
            rule.onNodeWithTag("notes-row-0").performTextInput(c.toString())
            settle(i + 1)
        }
        assertEquals("**a**", heard.last())
        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.Backspace) }
        settle(6)
        assertEquals("\\*\\*a\\*\\*", heard.last())
    }

    // @feature:tasks.description
    @Test
    fun backspaceRightAfterAListShortcutUndoesIt() {
        show("")
        rule.onNodeWithTag("notes-row-0").performTextInput("-")
        settle(1)
        // (A "-" typed as text is written so that it stays text, the list it makes as a list.)
        assertEquals("\\-", heard.last())
        rule.onNodeWithTag("notes-row-0").performTextInput(" ")
        await { rule.onNodeWithTag("notes-row-0").fetchSemanticsNode().config[SemanticsProperties.EditableText].text.drop(1).isEmpty() }
        settle(2)
        assertEquals(listOf("\\-", "-"), heard)
        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.Backspace) }
        settle(3)
        assertEquals("\\- ", heard.last())
        // Only the very next key: typing goes on in the paragraph.
        rule.onNodeWithTag("notes-row-0").performTextInput("a")
        settle(4)
        assertEquals("\\- a", heard.last())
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
        assertEquals("```\nlet a = 1;\n\n```", heard.last())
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

    // Backspace at the start of the text after a table selects the table, and a second one deletes it, as on the web.
    // @feature:tasks.description
    @Test
    fun backspaceAfterATableSelectsItAndASecondDeletesIt() {
        show("| a | b |\n| --- | --- |\n| 1 | 2 |\n\nx")
        val after = "notes-row-4"
        rule.onNodeWithTag(after).performTextInputSelection(TextRange(1))
        rule.onNodeWithTag(after).performKeyInput { pressKey(Key.Backspace) }
        await { rule.onAllNodes(hasTestTag("notes-table") and isSelected()).fetchSemanticsNodes().isNotEmpty() }
        // Nothing is deleted yet: the table and the text are there.
        assertEquals("x", rule.onNodeWithTag(after).fetchSemanticsNode().config[SemanticsProperties.EditableText].text.drop(1))
        assertTrue(heard.all { it.contains("| 1   | 2   |") })

        rule.onNodeWithTag(after).performKeyInput { pressKey(Key.Backspace) }
        await { count("notes-table") == 0 }
        assertEquals("x", heard.last().trim())
    }

    // A table pasted into a cell goes over the cells from there, the table growing to fit, as on the web.
    // @feature:tasks.description
    @Test
    fun aTablePastedIntoACellGoesOverItsCells() {
        show("| a | b |\n| --- | --- |\n| 1 | 2 |")
        rule.onNodeWithTag("notes-row-2").performTextInputSelection(TextRange(2))
        rule.onNodeWithTag("notes-row-2").performTextInput("| x |\n| --- |\n| 3 |")
        settle(1)
        val cells = heard.last().lines().filter { it.isNotBlank() }.map { row -> row.trim('|').split('|').map { it.trim() } }
        assertEquals(listOf(listOf("a", "b"), listOf("---", "---"), listOf("x", "2"), listOf("3", "")), cells)
    }

    // A picture is its words in a link's look, not loaded, and a tap opens its address, as in the web's editor.
    // @feature:tasks.description
    @Test
    fun aPictureShowsItsWordsAndATapOpensIt() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)
        val opened = mutableListOf<String>()
        rule.setContent {
            EnsydoTheme {
                NotesEditor("![the map](https://example.com/map.png) here", { heard += it }, links = NoteLinkContext(emptyMap(), openUrl = { opened += it }))
            }
        }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTouchInput { click(Offset(24f, centerY)) }
        rule.waitForIdle()
        assertEquals(listOf("https://example.com/map.png"), opened)
        // Typing after it keeps it as it was written.
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(7))
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        settle(1)
        assertEquals("![the map](https://example.com/map.png) here!", heard.last().trimEnd())
    }

    // An arrow onto a picture selects it as a node, as the web's editor does: Ctrl+C copies its words,
    // and typing replaces it.
    // @feature:tasks.description
    @Test
    fun anArrowSelectsAPictureThatCopyAndTypingActOn() {
        show("![the map](https://example.com/map.png) here")
        fun selection() = rule.onNodeWithTag("notes-row-0").fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange]
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(1))
        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.DirectionRight) }
        await { !selection().collapsed }
        rule.onNodeWithTag("notes-row-0").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.C) } }
        val clipboard = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
            .getSystemService(android.content.ClipboardManager::class.java)
        await { clipboard.primaryClip?.getItemAt(0)?.text?.toString() == "the map" }
        rule.onNodeWithTag("notes-row-0").performTextInput("X")
        await { heard.lastOrNull()?.trimEnd() == "X here" }
        // Away from a picture the field moves its own caret: nothing goes to the core.
        val before = heard.size
        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.DirectionRight) }
        rule.waitForIdle()
        assertEquals(before, heard.size)
    }

    // Ctrl+X puts a selected picture's words on the clipboard and deletes it, as the web's editor does.
    // @feature:tasks.description
    @Test
    fun ctrlXCutsASelectedPicture() {
        show("ab ![the map](https://example.com/map.png) cd")
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(4))
        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.DirectionRight) }
        await { !rule.onNodeWithTag("notes-row-0").fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange].collapsed }
        rule.onNodeWithTag("notes-row-0").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.X) } }
        await { heard.lastOrNull()?.trimEnd() == "ab  cd" }
        val clip = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
            .getSystemService(android.content.ClipboardManager::class.java).primaryClip
        assertEquals("the map", clip?.getItemAt(0)?.text?.toString())
    }

    // Shift-Enter replaces a selected picture with a line break, as on the web.
    // @feature:tasks.description
    @Test
    fun shiftEnterReplacesASelectedPicture() {
        show("ab ![p](https://x.com/p.png) cd")
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(4))
        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.DirectionRight) }
        await { !rule.onNodeWithTag("notes-row-0").fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange].collapsed }
        rule.onNodeWithTag("notes-row-0").performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.Enter) } }
        await { heard.lastOrNull()?.trimEnd() == "ab   \n cd" }
    }

    // Enter on a selected picture splits the paragraph before it and keeps it (the web's `splitBlock`);
    // in a list item it deletes it and splits the item there (`splitListItem`).
    // @feature:tasks.description
    @Test
    fun enterOnASelectedPictureSplitsAsTheWebDoes() {
        show("ab ![p](https://x.com/p.png) cd")
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(4))
        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.DirectionRight) }
        await { !rule.onNodeWithTag("notes-row-0").fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange].collapsed }
        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.Enter) }
        await { heard.lastOrNull()?.trimEnd() == "ab \n\n![p](https://x.com/p.png) cd" }
    }

    // @feature:tasks.description
    @Test
    fun enterOnASelectedPictureInAListItemDeletesItAndSplits() {
        show("- a ![p](https://x.com/p.png) b")
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(3))
        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.DirectionRight) }
        await { !rule.onNodeWithTag("notes-row-0").fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange].collapsed }
        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.Enter) }
        await { heard.lastOrNull()?.trimEnd() == "- a \n-  b" }
    }

    // Tab moves the list item in and keeps its picture selected: a Backspace then deletes it.
    // @feature:tasks.description
    @Test
    fun tabKeepsASelectedPictureSelected() {
        show("- a\n- b ![p](https://x.com/p.png) c")
        rule.onNodeWithTag("notes-row-1").performTextInputSelection(TextRange(3))
        rule.onNodeWithTag("notes-row-1").performKeyInput { pressKey(Key.DirectionRight) }
        await { !rule.onNodeWithTag("notes-row-1").fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange].collapsed }
        rule.onNodeWithTag("notes-row-1").performKeyInput { pressKey(Key.Tab) }
        await { heard.lastOrNull()?.trimEnd() == "- a\n  - b ![p](https://x.com/p.png) c" }
        rule.onNodeWithTag("notes-row-1").performKeyInput { pressKey(Key.Backspace) }
        await { heard.lastOrNull()?.trimEnd() == "- a\n  - b  c" }
    }

    // What a browser puts on the clipboard, pasted by the keyboard app, comes in as its headings, lists
    // and links.
    // @feature:tasks.description
    @Test
    fun aPageCopiedInTheBrowserPastesFormatted() {
        androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
            .getSystemService(android.content.ClipboardManager::class.java)
            .setPrimaryClip(android.content.ClipData.newHtmlText("page", "Trip pack", "<h2>Trip</h2><ul><li><b>pack</b></li><li><a href=\"https://x.com\">map</a></li></ul>"))
        show("")
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(1))
        rule.onNodeWithTag("notes-row-0").performTextInput("Trip pack")
        await { heard.lastOrNull()?.trimEnd() == "## Trip\n\n- **pack**\n- [map](https://x.com)" }
    }

    // Ctrl+Z undoes the last step and Ctrl+Shift+Z or Ctrl+Y redoes it, as the web editor's UndoRedo does.
    // @feature:tasks.description
    @Test
    fun ctrlZUndoesAndCtrlShiftZRedoes() {
        show("milk")
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(5))
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        settle(1)
        assertEquals("milk!", heard.last().trimEnd())
        rule.onNodeWithTag("notes-row-0").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.Z) } }
        settle(2)
        assertEquals("milk", heard.last().trimEnd())
        await { rule.onNodeWithTag("notes-row-0").fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.EditableText].text.endsWith("milk") }
        rule.onNodeWithTag("notes-row-0").performKeyInput { withKeyDown(Key.CtrlLeft) { withKeyDown(Key.ShiftLeft) { pressKey(Key.Z) } } }
        settle(3)
        assertEquals("milk!", heard.last().trimEnd())
        rule.onNodeWithTag("notes-row-0").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.Z) } }
        // Each step heard before the next key: an answer overtaken by a later one is never heard.
        settle(4)
        assertEquals("milk", heard.last().trimEnd())
        rule.onNodeWithTag("notes-row-0").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.Y) } }
        settle(5)
        assertEquals("milk!", heard.last().trimEnd())
    }

    /** Whether the table cell at [row], [col] is drawn selected. */
    private fun cellSelected(row: Int, col: Int) =
        rule.onAllNodes(hasTestTag("notes-cell-$row-$col") and isSelected()).fetchSemanticsNodes().isNotEmpty()

    // Shift and an arrow at a cell's edge select a range of cells, Ctrl+B makes all their text bold and
    // Backspace empties them, as prosemirror-tables and the web's shortcuts do.
    // @feature:tasks.description
    @Test
    fun shiftAndTheArrowsSelectCellsThatCtrlBAndBackspaceChange() {
        show("| a | b |\n| --- | --- |\n| 1 | 2 |\n| x | y |")
        // At the table's own edge there is no cell that way: the key stays the field's.
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(2))
        rule.onNodeWithTag("notes-row-0").performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.DirectionUp) } }
        rule.waitForIdle()
        assertTrue(!cellSelected(0, 0))
        val sel = rule.onNodeWithTag("notes-row-0").fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange]
        assertTrue("the field extends its own selection: $sel", !sel.collapsed)
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(2))
        rule.onNodeWithTag("notes-row-0").performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.DirectionRight) } }
        await { cellSelected(0, 0) && cellSelected(0, 1) }
        assertTrue(!cellSelected(1, 0))
        rule.onNodeWithTag("notes-row-1").performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.DirectionDown) } }
        await { cellSelected(1, 1) && cellSelected(1, 0) }
        rule.onNodeWithTag("notes-row-3").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.B) } }
        // (Selecting changes nothing but the empty line the first edit adds below the table.)
        await { heard.lastOrNull()?.let { cells(it) } == listOf(listOf("**a**", "**b**"), listOf("---", "---"), listOf("**1**", "**2**"), listOf("x", "y")) }
        rule.onNodeWithTag("notes-row-3").performKeyInput { pressKey(Key.Backspace) }
        await { heard.lastOrNull()?.let { cells(it) } == listOf(listOf("", ""), listOf("---", "---"), listOf("", ""), listOf("x", "y")) }
        // The range stays, as on the web; an arrow leaves it.
        assertTrue(cellSelected(0, 0))
        rule.onNodeWithTag("notes-row-3").performKeyInput { pressKey(Key.DirectionRight) }
        await { !cellSelected(0, 0) }
    }

    // An arrow at a cell's edge goes to the next cell (across rows, as prosemirror-tables' `arrow`),
    // up and down to the cell above or below, and out of the table at its edge.
    // @feature:tasks.description
    @Test
    fun theArrowsMoveBetweenTheCellsOfATable() {
        show("| a | b |\n| --- | --- |\n| 1 | 2 |\n\nq")
        fun focusedOn(i: Int) = rule.onAllNodes(hasTestTag("notes-row-$i") and isFocused()).fetchSemanticsNodes().isNotEmpty()
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(2))
        rule.onNodeWithTag("notes-row-0").performKeyInput { pressKey(Key.DirectionRight) }
        await { focusedOn(1) }
        rule.onNodeWithTag("notes-row-1").performKeyInput { pressKey(Key.DirectionDown) }
        await { focusedOn(3) }
        rule.onNodeWithTag("notes-row-3").performKeyInput { pressKey(Key.DirectionLeft) }
        await { focusedOn(2) }
        rule.onNodeWithTag("notes-row-2").performKeyInput { pressKey(Key.DirectionDown) }
        await { focusedOn(4) }
        // Away from a cell's edge the field moves its own caret.
        assertTrue(!cellSelected(0, 0))
    }

    // A click with Shift on a cell selects the cells from the one with the caret, as on the web.
    // @feature:tasks.description
    @Test
    fun aClickWithShiftSelectsTheCellsFromTheCaret() {
        show("| a | b |\n| --- | --- |\n| 1 | 2 |\n| x | y |")
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(1))
        val table = rule.onNodeWithTag("notes-table").fetchSemanticsNode().boundsInRoot
        val target = rule.onNodeWithTag("notes-cell-2-1").fetchSemanticsNode().boundsInRoot.center - table.topLeft
        rule.onNodeWithTag("notes-table").performMultiModalInput {
            key { keyDown(Key.ShiftLeft) }
            mouse { click(target) }
            key { keyUp(Key.ShiftLeft) }
        }
        await { cellSelected(0, 0) && cellSelected(1, 1) && cellSelected(2, 1) }
    }

    // A mouse drag from one cell into another selects the cells between; Ctrl+X puts their text on the
    // clipboard and empties them, as the web's editor does.
    // @feature:tasks.description
    @Test
    fun aDragAcrossCellsSelectsThemAndCtrlXCutsThem() {
        show("| a | b |\n| --- | --- |\n| 1 | 2 |")
        val table = rule.onNodeWithTag("notes-table").fetchSemanticsNode().boundsInRoot
        fun center(row: Int, col: Int) = rule.onNodeWithTag("notes-cell-$row-$col").fetchSemanticsNode().boundsInRoot.center - table.topLeft
        rule.onNodeWithTag("notes-table").performMouseInput {
            moveTo(center(1, 0))
            press()
            moveTo(center(1, 1))
            release()
        }
        await { cellSelected(1, 0) && cellSelected(1, 1) }
        assertTrue(!cellSelected(0, 0))
        rule.onNodeWithTag("notes-row-3").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.X) } }
        await { heard.lastOrNull()?.let { cells(it) } == listOf(listOf("a", "b"), listOf("---", "---"), listOf("", "")) }
        val clip = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
            .getSystemService(android.content.ClipboardManager::class.java).primaryClip
        assertEquals("1\n\n2", clip?.getItemAt(0)?.text?.toString())
    }

    // Typing over a range of cells empties them and types into the head cell; Ctrl+V fills every
    // cell with the clipboard's text, as the web's editor does.
    // @feature:tasks.description
    @Test
    fun typingOrAPasteOverARangeOfCellsReplacesThem() {
        show("| a | b |\n| --- | --- |\n| 1 | 2 |\n| x | y |")
        rule.onNodeWithTag("notes-row-2").performTextInputSelection(TextRange(2))
        rule.onNodeWithTag("notes-row-2").performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.DirectionRight) } }
        await { cellSelected(1, 0) && cellSelected(1, 1) }
        rule.onNodeWithTag("notes-row-3").performTextInput("Q")
        await { heard.lastOrNull()?.let { cells(it) } == listOf(listOf("a", "b"), listOf("---", "---"), listOf("", "Q"), listOf("x", "y")) }
        androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
            .getSystemService(android.content.ClipboardManager::class.java)
            .setPrimaryClip(android.content.ClipData.newPlainText("test", "Z"))
        rule.onNodeWithTag("notes-row-4").performTextInputSelection(TextRange(2))
        rule.onNodeWithTag("notes-row-4").performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.DirectionRight) } }
        await { cellSelected(2, 0) && cellSelected(2, 1) }
        rule.onNodeWithTag("notes-row-5").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.V) } }
        await { heard.lastOrNull()?.let { cells(it) } == listOf(listOf("a", "b"), listOf("---", "---"), listOf("", "Q"), listOf("Z", "Z")) }
    }

    // An IME's paste over a range of cells (text committed at once that is the clipboard's) fills
    // every cell, as Ctrl+V does; a word committed that isn't the clipboard's is typing.
    // @feature:tasks.description
    @Test
    fun anImePasteOverARangeOfCellsFillsThem() {
        show("| a | b |\n| --- | --- |\n| 1 | 2 |\n| x | y |")
        androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
            .getSystemService(android.content.ClipboardManager::class.java)
            .setPrimaryClip(android.content.ClipData.newPlainText("test", "Zz"))
        rule.onNodeWithTag("notes-row-2").performTextInputSelection(TextRange(2))
        rule.onNodeWithTag("notes-row-2").performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.DirectionRight) } }
        await { cellSelected(1, 0) && cellSelected(1, 1) }
        rule.onNodeWithTag("notes-row-3").performTextInput("Qq")
        await { heard.lastOrNull()?.let { cells(it) } == listOf(listOf("a", "b"), listOf("---", "---"), listOf("", "Qq"), listOf("x", "y")) }
        rule.onNodeWithTag("notes-row-4").performTextInputSelection(TextRange(2))
        rule.onNodeWithTag("notes-row-4").performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.DirectionRight) } }
        await { cellSelected(2, 0) && cellSelected(2, 1) }
        rule.onNodeWithTag("notes-row-5").performTextInput("Zz")
        await { heard.lastOrNull()?.let { cells(it) } == listOf(listOf("a", "b"), listOf("---", "---"), listOf("", "Qq"), listOf("Zz", "Zz")) }
    }

    // Ctrl+C on a range of cells puts their text and an HTML table on the clipboard; Ctrl+V over
    // another range puts the cells back as a grid (not the whole text in every cell), as on the web.
    // @feature:tasks.description
    @Test
    fun copiedCellsPasteBackAsAGrid() {
        show("| a | b |\n| --- | --- |\n| 1 | 2 |\n| x | y |")
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(2))
        rule.onNodeWithTag("notes-row-0").performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.DirectionRight) } }
        await { cellSelected(0, 0) && cellSelected(0, 1) }
        rule.onNodeWithTag("notes-row-1").performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.DirectionDown) } }
        await { cellSelected(0, 0) && cellSelected(1, 1) }
        rule.onNodeWithTag("notes-row-3").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.C) } }
        val clipboard = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
            .getSystemService(android.content.ClipboardManager::class.java)
        await { clipboard.primaryClip?.getItemAt(0)?.htmlText != null }
        assertEquals("a\n\nb\n\n1\n\n2", clipboard.primaryClip?.getItemAt(0)?.text?.toString())
        rule.onNodeWithTag("notes-row-4").performTextInputSelection(TextRange(2))
        rule.onNodeWithTag("notes-row-4").performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.DirectionRight) } }
        await { cellSelected(2, 0) && cellSelected(2, 1) }
        rule.onNodeWithTag("notes-row-5").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.V) } }
        // The range of one row takes the copied cells' first row (`clipCells`).
        await { heard.lastOrNull()?.let { cells(it) } == listOf(listOf("a", "b"), listOf("---", "---"), listOf("1", "2"), listOf("a", "b")) }
    }

    // A spreadsheet's cells (their HTML table beside tab-separated text), pasted by the keyboard app
    // into a paragraph, come in as a table, as on the web.
    // @feature:tasks.description
    @Test
    fun aSpreadsheetsCellsPasteAsATable() {
        show("note")
        androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
            .getSystemService(android.content.ClipboardManager::class.java)
            .setPrimaryClip(
                android.content.ClipData.newHtmlText(
                    "sheet",
                    "Name\tQty\nmilk\t2",
                    "<meta charset=\"utf-8\"><google-sheets-html-origin><style>td{}</style><table><tbody><tr><td>Name</td><td>Qty</td></tr><tr><td>milk</td><td>2</td></tr></tbody></table>",
                ),
            )
        rule.onNodeWithTag("notes-row-0").performTextInputSelection(TextRange(5))
        rule.onNodeWithTag("notes-row-0").performTextInput("Name\tQty\nmilk\t2")
        await { heard.lastOrNull()?.let { md -> md.startsWith("note\n\n|") && cells(md.substringAfter("note\n\n")) == listOf(listOf("", ""), listOf("---", "---"), listOf("Name", "Qty"), listOf("milk", "2")) } == true }
    }

    /** A Markdown table's cells, row by row (a delimiter row's as `---`). */
    private fun cells(markdown: String): List<List<String>> =
        markdown.lines().filter { it.isNotBlank() }.map { row ->
            row.trim().trim('|').split('|').map { c -> c.trim().let { if (it.isNotEmpty() && it.all { ch -> ch == '-' }) "---" else it } }
        }
}
