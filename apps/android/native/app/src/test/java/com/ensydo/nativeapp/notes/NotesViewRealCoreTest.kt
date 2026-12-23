package com.ensydo.nativeapp.notes

import androidx.compose.foundation.layout.Box
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test

/** A comment's Markdown only shown, read by the real core (`-PrustLib`, as [NotesEditorRealCoreTest]). */
class NotesViewRealCoreTest : NotesComposeTest() {
    private val opened = mutableListOf<String>()

    private fun show(markdown: String) {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)
        val tasks = mapOf("Tr1pPl4n" to LinkedTask("Tr1pPl4n", "task-1", "Plan the route", false))
        val links = NoteLinkContext(tasks, openTask = { opened += "task:$it" }, openUrl = { opened += "url:$it" }, openApp = { opened += "app:$it" })
        rule.setContent { EnsydoTheme { Box { NotesView(markdown, UniffiNotesCore("https://app.ensydo.com"), links = links) } } }
        await { count("notes-view") > 0 }
    }

    private fun words(row: Int) =
        rule.onNodeWithTag("notes-text-$row").fetchSemanticsNode().config[SemanticsProperties.Text].joinToString("") { it.text }

    // @feature:comments.links
    @Test
    fun aCommentShowsItsFormattingAndNothingInItIsAField() {
        show("**Two** things:\n\n- [x] tickets\n- [ ] seats")
        assertEquals(listOf("Two things:", "tickets", "seats"), (0..2).map(::words))
        // (The editor's empty last line isn't there.)
        assertEquals(0, count("notes-text-3"))
        assertEquals(0, rule.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().size)
        rule.onNodeWithTag("notes-check-1").assertIsNotEnabled()
    }

    // @feature:comments.links
    @Test
    fun aLinkInACommentOffersToOpenOrCopyIt() {
        show("https://app.ensydo.com/t/Tr1pPl4n\n\n[a site](https://example.com/)")
        // (The chip's own spaces don't break.)
        assertEquals("▢ Plan the route", words(0).replace(Regex("[\\p{Z}\\s]+"), " ").trim())
        for (row in 0..1) {
            rule.onNodeWithTag("notes-text-$row").performTouchInput { click(Offset(20f, centerY)) }
            rule.waitForIdle()
            assertEquals(1, count("link-menu-copy"))
            assertEquals(0, count("link-menu-edit") + count("link-menu-remove"))
            // (A long press on its words selects nothing: they are in another window than the comment.)
            rule.onNodeWithTag("link-menu-open").performTouchInput { longClick() }
            rule.waitForIdle()
            if (count("link-menu-open") > 0) rule.onNodeWithTag("link-menu-open").performClick()
            rule.waitForIdle()
        }
        assertEquals(listOf("task:task-1", "url:https://example.com/"), opened)
    }
}
