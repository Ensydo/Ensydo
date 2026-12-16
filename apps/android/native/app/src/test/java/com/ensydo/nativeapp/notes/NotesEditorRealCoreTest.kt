package com.ensydo.nativeapp.notes

import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextInputSelection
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

    @Test
    fun anInputRuleRunsAsTheWebsDoes() {
        show("")
        rule.onNodeWithTag("notes-row-0").performTextInput("#")
        rule.onNodeWithTag("notes-row-0").performTextInput(" ")
        rule.onNodeWithTag("notes-row-0").performTextInput("Title")
        settle(3)
        assertEquals("# Title\n\n", heard.last())
    }
}
