package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.selection.SelectionModel
import com.ensydo.nativeapp.ui.dates.WhenModel
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** The bulk bar's More menu: Pin (Unpin when every one is pinned) and a priority. */
class BulkBarComposeTest : NotesComposeTest() {
    private val pins = mutableListOf<Unit>()
    private val priorities = mutableListOf<Int>()
    private val turned = mutableListOf<Boolean>()

    private var dated = 0
    private var tagged = 0
    private var assigning = 0

    private fun show(pinned: Boolean, toNote: Boolean = false, toTask: Boolean = false, dates: WhenModel? = null, shared: Boolean = false, moreAsked: () -> Int = { 0 }) {
        rule.setContent {
            EnsydoTheme {
                BulkBar(
                    SelectionModel(listOf("a", "b"), "work", open = 2, pinned = pinned, toNote = toNote, toTask = toTask, dates = dates),
                    null,
                    onClear = {},
                    onDate = { dated++ },
                    onDone = {},
                    onMove = {},
                    onDelete = {},
                    onPin = { pins.add(Unit) },
                    onPriority = { priorities.add(it) },
                    onConvert = { turned.add(it) },
                    onTags = { tagged++ },
                    onAssign = if (shared) ({ assigning++ }) else null,
                    moreAsked = moreAsked(),
                )
            }
        }
    }

    /** The count has little room between the buttons: a number, said in full to TalkBack. */
    // @feature:tasks.selection
    @Test
    fun the_count_is_a_number_said_in_full() {
        show(pinned = false)
        rule.onNodeWithTag("bulk-count").assert(hasText("2")).assert(hasContentDescription("2 selected"))
    }

    /** A right-click on a picked row asks for More (the web's menu for all of them). */
    // @feature:tasks.context-menu
    @Test
    fun more_opens_when_asked_from_a_row() {
        var asked by mutableIntStateOf(0)
        show(pinned = false, moreAsked = { asked })
        assertEquals(0, count("bulk-more-menu"))
        asked++
        rule.waitForIdle()
        rule.onNodeWithTag("bulk-pin").assertExists()
    }

    /** The bar shown again after an earlier ask (a new selection) doesn't open More by itself. */
    // @feature:tasks.context-menu
    @Test
    fun an_earlier_ask_doesnt_open_more_when_the_bar_comes_back() {
        show(pinned = false, moreAsked = { 3 })
        rule.waitForIdle()
        assertEquals(0, count("bulk-more-menu"))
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
    fun tags_opens_the_tag_sheet() {
        show(pinned = false)
        rule.onNodeWithTag("bulk-tags").performClick()
        assertEquals(1, tagged)
    }

    // @feature:tasks.batch-actions
    @Test
    fun more_offers_assign_only_for_a_shared_list() {
        show(pinned = false)
        rule.onNodeWithTag("bulk-more").performClick()
        assertEquals(0, count("bulk-assign"))
    }

    // @feature:tasks.batch-actions
    @Test
    fun more_assigns_them_in_a_shared_list() {
        show(pinned = false, shared = true)
        rule.onNodeWithTag("bulk-more").performClick()
        rule.onNodeWithTag("bulk-assign").performClick()
        assertEquals(1, assigning)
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

    // @feature:tasks.batch-actions
    @Test
    fun more_turns_them_into_notes_or_tasks_when_some_can() {
        show(pinned = false, toNote = true, toTask = true)
        rule.onNodeWithTag("bulk-more").performClick()
        rule.onNodeWithTag("bulk-to-note").performClick()
        rule.onNodeWithTag("bulk-more").performClick()
        rule.onNodeWithTag("bulk-to-task").performClick()
        assertEquals(listOf(true, false), turned)
    }

    // @feature:tasks.batch-actions
    @Test
    fun no_turn_into_when_none_can() {
        show(pinned = false)
        rule.onNodeWithTag("bulk-more").performClick()
        assertEquals(0, count("bulk-to-note"))
        assertEquals(0, count("bulk-to-task"))
    }

    // @feature:tasks.batch-actions
    @Test
    fun date_opens_the_when_picker() {
        show(pinned = false, dates = WhenModel.parse(JSONObject("""{"row":{},"picker":{"quick":[{"kind":"today","date":"2026-12-17","on":false}]}}""")))
        rule.onNodeWithTag("bulk-date").performClick()
        assertEquals(1, dated)
    }

    // @feature:tasks.batch-actions
    @Test
    fun no_date_without_a_picker() {
        show(pinned = false)
        assertEquals(0, count("bulk-date"))
    }
}
