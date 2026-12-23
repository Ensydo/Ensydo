package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.RowArea
import com.ensydo.nativeapp.RowMark
import com.ensydo.nativeapp.RowWhen
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** Where a row's parts stand, whatever its text (gu2BJ9B8). */
class TaskRowLayoutTest : NotesComposeTest() {
    private val start = DateFact("2027-01-03", "09:00", 18, "dateWithYear")
    private val full = TaskRow(
        "t1", "Book the flights", false, "l1", listName = "Holidays with the whole family",
        tags = listOf("a-very-long-tag-for-a-row", "two"), comments = 1, attachments = 1, hasNotes = true,
        `when` = RowWhen(false, start, "date", "plain", repeat = true, calendar = false, bell = true, left = null),
    )

    private fun show(task: TaskRow, width: Int = 396, tinted: Boolean = false) = rule.setContent {
        EnsydoTheme {
            Box(Modifier.width(width.dp)) {
                TaskRow(task, remember { Chrome() }, onOpen = {}, onCheck = { _, _ -> }, showList = true, tinted = tinted)
            }
        }
    }

    private fun at(tag: String): Rect = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot

    private fun marksKeepTheirWidth() {
        show(full)
        val marks = at("row-marks")
        val density = rule.density.density
        // Three marks of 12 dp, 10 dp apart; the row's end padding is outside them.
        assertEquals(56f, marks.width / density, 1f)
        assertTrue("the marks end inside the row", marks.right <= at("task-t1").right)
        assertTrue("list and tags still show", at("row-list").width > 0f && at("row-tags").width > 0f)
        assertTrue("nothing overlaps", at("row-list").right <= at("row-tags").left && at("row-tags").right <= marks.left)
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun aLongListNameAndTagGiveWayToTheMarks() = marksKeepTheirWidth()

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.3f)
    fun atLargeTextToo() = marksKeepTheirWidth()

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun detailsOnTheirOwnLineLeaveAsMuchRoomUnderThemAsATitleDoes() {
        rule.setContent {
            EnsydoTheme {
                Column(Modifier.width(396.dp)) {
                    for (t in listOf(TaskRow("plain", "Book the flights", false, "l1"), full)) {
                        TaskRow(t, remember { Chrome() }, onOpen = {}, onCheck = { _, _ -> }, showList = true)
                    }
                }
            }
        }
        val title = rule.onAllNodesWithText("Book the flights", useUnmergedTree = true).fetchSemanticsNodes().first().boundsInRoot
        val under = at("task-plain").bottom - title.bottom
        assertTrue("the details have a line of their own", at("row-list").top > at("check-t1").top + title.height)
        assertEquals(under, at("task-t1").bottom - at("row-list").bottom, rule.density.density)
    }

    /** Their face, said by name; a board that shows no people leaves it out, not the rest. */
    // @feature:share.assign @feature:board.cards
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun whoItsAssignedToIsAFaceWithAName() {
        var shows by mutableStateOf(RowShows.All)
        var task by mutableStateOf(TaskRow("t1", "Book the flights", false, "l1", tags = listOf("travel"), assignee = "u2", who = CardAssignee("u2", "Bob", false, "teal", "B")))
        rule.setContent { EnsydoTheme { TaskRow(task, remember { Chrome() }, onOpen = {}, onCheck = { _, _ -> }, shows = shows) } }
        rule.onNodeWithTag("row-assignee", useUnmergedTree = true).assertTextEquals("Assigned to Bob")
        // Yourself, without a profile's name.
        task = task.copy(who = CardAssignee("u1", "", true, "teal", "A"))
        rule.waitForIdle()
        rule.onNodeWithTag("row-assignee", useUnmergedTree = true).assertTextEquals("Assigned to you")
        shows = RowShows(people = false)
        rule.waitForIdle()
        rule.onNodeWithTag("row-assignee", useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithTag("row-tags", useUnmergedTree = true).assertExists()
    }

    private fun checkboxIsLevel() {
        show(TaskRow("t1", "Book the flights", false, "l1"))
        val title = rule.onNodeWithText("Book the flights", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        assertEquals(title.center.y, at("check-t1").center.y, rule.density.density / 2f)
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun theCheckboxStandsLevelWithTheTitle() = checkboxIsLevel()

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun theCheckboxStandsLevelWithALargeTitle() = checkboxIsLevel()

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 2f)
    fun andWithTheLargest() = checkboxIsLevel()

    /** A list's name has room for the same words at large text (eTJgNVCf: "Wohnung…" with half the line empty). */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 2f)
    fun aListNameIsNotCutAtTheLargest() {
        show(TaskRow("t1", "Book the flights", false, "l1", listName = "Wohnungssuche"))
        val lines = ArrayList<TextLayoutResult>()
        rule.onNodeWithText("Wohnungssuche", useUnmergedTree = true).performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(lines) }
        assertEquals("Wohnungssuche".length, lines.single().getLineEnd(0, visibleEnd = true))
    }

    /** Its list with its icon and area, and its section, in the web's order; three long names share the line. */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun aRowSaysItsListAreaAndSection() {
        val mark = RowMark(ListGlyph.Lucide(LucidePaths.Inbox), "green", false)
        show(full.copy(listName = "Beds", listMark = mark, area = RowArea("Garden"), sectionName = "Everything for the spring"))
        rule.onNodeWithText("Garden › Beds", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("row-section", useUnmergedTree = true).assertTextEquals("In section Everything for the spring")
        val parts = listOf("row-list", "row-section", "row-tags", "row-marks").map(::at)
        parts.zipWithNext { a, b -> assertTrue("in order, nothing overlaps", a.right <= b.left) }
        assertTrue("inside the row", parts.last().right <= at("task-t1").right)
        assertTrue("each still shows", parts.all { it.width > 30f * rule.density.density })
    }

    /** On a page that mixes lists, a list that asks for it shows its colour at the row's start, inside the row and left of the box. */
    // @feature:lists.color-on-tasks
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun aMixedPageShowsTheListsColourAtTheRowsStart() {
        show(full.copy(tint = "teal"), tinted = true)
        val bar = at("list-tint")
        val row = at("task-t1")
        assertTrue("at the row's start", bar.left >= row.left - 1f && bar.right <= at("check-t1").left)
        assertTrue("inside the row's height", bar.top > row.top && bar.bottom < row.bottom)
    }

    @Test
    fun aListsOwnPageOrAListWithoutTheTintHasNoBar() {
        show(full.copy(tint = "teal"), tinted = false)
        rule.onNodeWithTag("list-tint", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun noTintNoBar() {
        show(full, tinted = true)
        rule.onNodeWithTag("list-tint", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun theAppsOwnAreasAndUntitledNamesAreWorded() {
        val mark = RowMark(ListGlyph.Lucide(LucidePaths.List), null, false)
        show(TaskRow("t1", "Dig", false, "l1", listMark = mark, area = RowArea(null, shared = true), sectionName = ""))
        rule.onNodeWithText("Shared with you › Untitled", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("row-section", useUnmergedTree = true).assertTextEquals("In section Untitled")
    }

    // A note has nothing to tick: its mark, and a tap there opens it as the rest of the row does (KJbfjQuW).
    // @feature:notes.add
    @Test
    fun aNotesRowHasItsMarkInsteadOfTheBox() {
        val done = mutableListOf<String>()
        var opened = 0
        rule.setContent {
            EnsydoTheme {
                TaskRow(TaskRow("n1", "The door code", false, "l1", kind = "note"), remember { Chrome() }, onOpen = { opened++ }, onCheck = { t, _ -> done += t.id })
            }
        }
        rule.onNodeWithTag("check-n1", useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithTag("note-n1", useUnmergedTree = true).assertExists().performTouchInput { click() }
        rule.waitForIdle()
        assertEquals(1, opened)
        assertEquals(emptyList<String>(), done)
    }
}
