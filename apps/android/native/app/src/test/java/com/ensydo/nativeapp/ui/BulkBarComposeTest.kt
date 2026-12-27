package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.isSelected
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.BrowseSection
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.selection.SelectionModel
import com.ensydo.nativeapp.ui.dates.WhenModel
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The bulk bar's More menu: Pin (Unpin when every one is pinned) and a priority. */
class BulkBarComposeTest : NotesComposeTest() {
    private val pins = mutableListOf<Unit>()
    private val turned = mutableListOf<Boolean>()

    private var dated = 0
    private var moved = 0
    private var prioritised = 0
    private var deleted = 0
    private var tagged = 0
    private var assigning = 0

    private fun show(pinned: Boolean, toNote: Boolean = false, toTask: Boolean = false, dates: WhenModel? = null, shared: Boolean = false, moreAsked: () -> Int = { 0 }) {
        rule.setContent {
            EnsydoTheme {
                BulkBar(
                    SelectionModel(listOf("a", "b"), "work", open = 2, pinned = pinned, toNote = toNote, toTask = toTask, dates = dates),
                    onClear = {},
                    onDate = { dated++ },
                    onDone = {},
                    onMove = { moved++ },
                    onDelete = { deleted++ },
                    onPin = { pins.add(Unit) },
                    onPriority = { prioritised++ },
                    onConvert = { turned.add(it) },
                    onTags = { tagged++ },
                    onAssign = if (shared) ({ assigning++ }) else null,
                    moreAsked = moreAsked(),
                )
            }
        }
    }

    /** The count is a number where the words don't fit ([BulkBarScreenshotTest]), and always said in full to TalkBack. */
    // @feature:tasks.selection
    @Test
    fun the_count_is_said_in_full() {
        show(pinned = false)
        rule.onNodeWithTag("bulk-count").assert(hasContentDescription("2 selected"))
    }

    /** On the narrowest phone with the largest text the words give way, never the buttons (8bD84R6A). */
    // @feature:tasks.selection
    @Test
    @Config(qualifiers = "de-w320dp-h640dp-xxhdpi", fontScale = 2f)
    fun the_buttons_keep_their_size() {
        show(pinned = false, dates = WhenModel.parse(JSONObject("""{"row":{},"picker":{"quick":[{"kind":"today","date":"2026-12-17","on":false}]}}""")))
        val bar = rule.onNodeWithTag("bulk-bar").getBoundsInRoot()
        assertEquals(60f, bar.height.value, 0.5f)
        val buttons = listOf("clear", "date", "done", "move", "tags", "more").map { rule.onNodeWithTag("bulk-$it").getBoundsInRoot() }
        for (b in buttons) {
            assertEquals(44f, b.width.value, 0.5f)
            assertEquals(44f, b.height.value, 0.5f)
        }
        buttons.zipWithNext { a, b -> assertTrue(b.left >= a.right - 0.5.dp) }
        assertTrue(buttons.last().right <= bar.right)
    }

    /** Delete isn't on the bar, where a finger could slip onto it: it's the last of More's (8bD84R6A). */
    // @feature:tasks.batch-actions
    @Test
    fun delete_is_the_last_of_more() {
        show(pinned = false, toNote = true)
        assertEquals(0, count("bulk-delete"))
        rule.onNodeWithTag("bulk-more").performClick()
        val delete = rule.onNodeWithTag("bulk-delete")
        assertTrue(delete.getBoundsInRoot().top >= rule.onNodeWithTag("bulk-to-note").getBoundsInRoot().bottom)
        delete.performClick()
        assertEquals(1, deleted)
        assertEquals(0, count("bulk-more-menu"))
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
        rule.onNodeWithTag("bulk-priority").assert(hasText("Priority")).performClick()
        assertEquals(1, prioritised)
    }

    // @feature:tasks.batch-actions
    @Test
    fun move_opens_its_sheet() {
        show(pinned = false)
        rule.onNodeWithTag("bulk-move").performClick()
        assertEquals(1, moved)
    }

    private fun page(body: SheetPageBody) = rule.setContent { EnsydoTheme { SheetSurface { body(SheetNav(null, { done++ }, {})) } } }

    private var done = 0

    /** What they have in common is ticked: nothing when they differ. */
    // @feature:tasks.batch-actions
    @Test
    fun the_priority_they_all_have_is_ticked() {
        var current by mutableStateOf<Int?>(3)
        val set = mutableListOf<Int>()
        rule.setContent { EnsydoTheme { SheetSurface { priorityPage(priorityEntries(current) { set.add(it) })(SheetNav(null, { done++ }, {})) } } }
        rule.onNodeWithTag("menu-priority-3").assertIsSelected()
        current = null
        rule.waitForIdle()
        assertEquals(0, rule.onAllNodes(isSelected()).fetchSemanticsNodes().size)
        rule.onNodeWithTag("menu-priority-0").performClick()
        assertEquals(listOf(0), set)
        assertEquals(1, done)
    }

    /** Several go to a list in one tap: no sections to pick, and their own list takes them out of theirs. */
    // @feature:tasks.batch-actions
    @Test
    fun several_move_to_a_list_in_one_tap() {
        val to = mutableListOf<String>()
        val work = BrowsePlace("work", "Work", 0, 0, sections = listOf(BrowseSection("s", "Plans")))
        val lists = BrowseModel(BrowsePlace("inbox", "Inbox", 0, 0), listOf(BrowseArea(null, null, false, listOf(work))), false)
        page(movePage(lists, "work", null, pinned = false, many = true) { list, _ -> to.add(list) })
        rule.onNodeWithTag("move-to-work").assertIsSelected().performClick()
        rule.onNodeWithTag("move-to-inbox").performClick()
        assertEquals(listOf("work", "inbox"), to)
        assertEquals(2, done)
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
