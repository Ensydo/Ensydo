package com.ensydo.nativeapp.ui

import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.selection.SelectionModel
import org.junit.Assert.assertEquals
import org.junit.Test

/** The bulk bar's More menu: Pin (Unpin when every one is pinned) and a priority. */
class BulkBarComposeTest : NotesComposeTest() {
    private val pins = mutableListOf<Unit>()
    private val priorities = mutableListOf<Int>()

    private fun show(pinned: Boolean) {
        rule.setContent {
            EnsydoTheme {
                BulkBar(
                    SelectionModel(listOf("a", "b"), "work", open = 2, pinned = pinned),
                    null,
                    {}, {}, {}, {},
                    onPin = { pins.add(Unit) },
                    onPriority = { priorities.add(it) },
                )
            }
        }
    }

    // @feature:tasks.batch-actions
    @Test
    fun more_pins_them() {
        show(pinned = false)
        rule.onNodeWithTag("bulk-more").performClick()
        rule.onNodeWithTag("bulk-pin").assert(hasText("Pin")).performClick()
        assertEquals(1, pins.size)
        // The menu closes.
        assertEquals(0, count("bulk-more-menu"))
    }

    // @feature:tasks.batch-actions
    @Test
    fun when_every_one_is_pinned_more_offers_unpin() {
        show(pinned = true)
        rule.onNodeWithTag("bulk-more").performClick()
        rule.onNodeWithTag("bulk-pin").assert(hasText("Unpin")).performClick()
        assertEquals(1, pins.size)
    }

    // @feature:tasks.batch-actions
    @Test
    fun more_sets_a_priority() {
        show(pinned = false)
        rule.onNodeWithTag("bulk-more").performClick()
        rule.onNodeWithTag("bulk-priority-3").performClick()
        rule.onNodeWithTag("bulk-more").performClick()
        rule.onNodeWithTag("bulk-priority-0").performClick()
        assertEquals(listOf(3, 0), priorities)
    }
}
