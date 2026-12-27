package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.Progress
import com.ensydo.nativeapp.RowWhen
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.area.AreaListContent
import com.ensydo.nativeapp.screens.area.sampleAreaList
import com.ensydo.nativeapp.screens.list.DropSlot
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.SectionActions
import com.ensydo.nativeapp.screens.list.sampleDoneList
import com.ensydo.nativeapp.screens.smart.SmartViewCard
import com.ensydo.nativeapp.screens.today.TodayContent
import com.ensydo.nativeapp.screens.today.sampleTodayWithRoutines
import com.ensydo.nativeapp.screens.today.sampleTodayByPriority
import com.ensydo.nativeapp.screens.upcoming.UpcomingContent
import com.ensydo.nativeapp.screens.upcoming.sampleUpcoming
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * The list screens with TalkBack (eTJgNVCf): everything that can be tapped has a name and 48 dp of
 * room, sections are headings to jump by, and a row says and offers what the eye and a swipe get.
 */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class ListsAccessibilityTest : NotesComposeTest() {
    private fun <T> SemanticsNode.at(key: SemanticsPropertyKey<T>): T? = config.getOrNull(key)

    /** What TalkBack finds, in its order: not what's composed but nowhere (a section's title that could stay under the header). */
    private fun all(n: SemanticsNode = rule.onRoot().fetchSemanticsNode()): List<SemanticsNode> =
        listOf(n) + n.children.filter { it.layoutInfo.isPlaced }.sortedBy { it.at(SemanticsProperties.TraversalIndex) ?: 0f }.flatMap(::all)

    private fun node(tag: String) = rule.onNode(hasTestTag(tag) and inSight).fetchSemanticsNode()

    private fun words(n: SemanticsNode) = n.at(SemanticsProperties.Text).orEmpty().map { it.text }

    private fun show(looks: Set<String> = emptySet(), content: @Composable () -> Unit) {
        rule.setContent {
            CompositionLocalProvider(LocalDev provides DevState(on = looks)) {
                EnsydoTheme { Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { content() } }
            }
        }
        rule.waitForIdle()
    }

    private fun assertNamedAndRoomy() {
        // (Not the row the screen's end cuts off.)
        val end = rule.onRoot().fetchSemanticsNode().size.height
        val taps = all().filter { it.at(SemanticsActions.OnClick) != null && it.positionInRoot.y + it.size.height <= end }
        assertTrue(taps.isNotEmpty())
        for (n in taps) {
            val what = "${n.at(SemanticsProperties.TestTag)} ${words(n)}"
            assertTrue("$what has no name", words(n).any { it.isNotBlank() } || !n.at(SemanticsProperties.ContentDescription).isNullOrEmpty())
            // (Compose widens a small one's touch area to the least it allows.)
            val least = 47.5f * n.layoutInfo.density.density
            assertTrue("$what is small: ${n.touchBoundsInRoot}", n.touchBoundsInRoot.width >= least && n.touchBoundsInRoot.height >= least)
        }
    }

    private fun headings() = all().filter { it.at(SemanticsProperties.Heading) != null }.map { words(it).first() }

    private fun list(folded: Set<String>, onFold: (String) -> Unit = {}, looks: Set<String> = emptySet()) = show(looks) {
        ListContent(
            ScreenState.Ready(sampleDoneList), folded, remember { Chrome() }, PageHead("Work", LucidePaths.List, LocalColors.current.violet500), "route-list", rememberLazyListState(),
            {}, { _, _ -> }, {}, {}, {}, onFold, {}, sections = SectionActions({ _, _ -> }, { _, _ -> }, {}),
        )
    }

    // @feature:sections.manage
    @Test
    fun `a list's sections are headings that fold`() {
        val folds = ArrayList<String>()
        list(setOf("s2"), { folds += it })
        assertNamedAndRoomy()
        assertEquals(listOf("Work", "Pinned", "This week", "Later", "Someday", "Completed"), headings())
        val open = node("section-sec:s1")
        rule.runOnIdle { open.at(SemanticsActions.Collapse)!!.action!!() }
        val folded = node("section-sec:s2")
        rule.runOnIdle { folded.at(SemanticsActions.Expand)!!.action!!() }
        assertEquals(listOf("s1", "s2"), folds)
    }

    /** TalkBack can't drag: a row offers a step up and down, which is the drop a drag there makes. */
    // @feature:tasks.drag-reorder
    @Test
    fun `a row moves up and down`() {
        val drops = ArrayList<Pair<String, DropSlot>>()
        show {
            ListContent(
                ScreenState.Ready(sampleDoneList), emptySet(), remember { Chrome() }, PageHead("Work", LucidePaths.List, LocalColors.current.violet500), "route-list", rememberLazyListState(),
                {}, { _, _ -> }, {}, {}, {}, {}, {}, onDrop = { id, slot -> drops += id to slot },
            )
        }
        val part = sampleDoneList.parts.first { it.key == "sec:s1" }
        val top = part.rows.filter { it.depth == 0 }.map { it.task.id }
        val last = node("task-${top.last()}").at(SemanticsActions.CustomActions)!!
        rule.runOnIdle { last.first { it.label == "Move up" }.action() }
        assertEquals(listOf(top.last() to DropSlot("sec:s1", top[top.lastIndex - 1], 0)), drops)
        assertTrue(last.any { it.label == "Move down" })
        // A subtask stays under its task.
        val sub = part.rows.first { it.depth > 0 }.task.id
        assertTrue(node("task-$sub").at(SemanticsActions.CustomActions).orEmpty().none { it.label.startsWith("Move") })
    }

    @Test
    fun `a list in the new looks`() {
        list(emptySet(), looks = setOf("list-header=A", "list-groups=A"))
        assertNamedAndRoomy()
        assertEquals(listOf("Work", "Pinned", "This week"), headings().take(3))
    }

    /** Drawn over the rows, it's still read first, as a heading and not as something to tap. */
    @Test
    fun `the header that stays`() = overTheRows("F")

    @Test
    fun `the header that turns into the island`() = overTheRows("D")

    private fun overTheRows(look: String) {
        list(emptySet(), looks = setOf("list-header=$look"))
        assertNamedAndRoomy()
        assertEquals(listOf("Work", "Pinned", "This week"), headings().take(3))
        assertEquals("only one title", 1, headings().count { it == "Work" })
        assertTrue(all().none { "Work" in words(it) && it.at(androidx.compose.ui.semantics.SemanticsActions.OnClick) != null })
    }

    @Test
    fun today() {
        show { TodayContent(ScreenState.Ready(sampleTodayWithRoutines), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> }, now = 0, onView = {}) }
        assertNamedAndRoomy()
        assertEquals(listOf("Today", "Routines", "Pinned", "Overdue", "Inbox"), headings().take(5))
    }

    @Test
    fun upcoming() {
        show { UpcomingContent(ScreenState.Ready(sampleUpcoming), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> }, now = 0, onView = {}) }
        assertNamedAndRoomy()
        assertEquals(listOf("Upcoming", "Pinned", "Overdue", "Tomorrow"), headings().take(4))
    }

    @Test
    fun `View options`() {
        show { SmartViewCard(remember { Chrome().apply { headerMenu = HeaderMenu.View } }, sampleTodayByPriority.options, {}, overdue = true) }
        assertNamedAndRoomy()
    }

    /** An area's list is a heading too, but a tap opens it: it doesn't fold. */
    @Test
    fun `an area's lists are headings that open`() {
        val opened = ArrayList<String>()
        show { AreaListContent(sampleAreaList, remember { Chrome() }, rememberLazyListState(), { opened += it }) }
        assertNamedAndRoomy()
        // Its routines first, then its lists (Garden's emoji is read before its name).
        assertEquals(listOf("Home", "Routines", "Chores", "\uD83C\uDF31", "Repairs"), headings())
        val chores = all().first { it.at(SemanticsProperties.Heading) != null && words(it).first() == "Chores" }
        assertEquals(null, chores.at(SemanticsActions.Collapse))
        // Its count of open tasks after its name (none for Repairs, which has none), and what a tap does.
        assertEquals(listOf("Chores", "2"), words(chores))
        val repairs = all().first { it.at(SemanticsProperties.Heading) != null && words(it).first() == "Repairs" }
        assertEquals(listOf("Repairs"), words(repairs))
        assertEquals("Open Chores", chores.at(SemanticsActions.OnClick)!!.label)
        rule.runOnIdle { chores.at(SemanticsActions.OnClick)!!.action!!() }
        assertEquals(listOf("chores"), opened)
    }

    /** While tasks are selected, a row says whether it is: a state in words (its priority) would replace that. */
    @Test
    fun `a selected row with a priority says it is selected`() {
        val task = TaskRow("a", "Send the invoice", done = false, priority = 3)
        show {
            CompositionLocalProvider(LocalRowSelection provides RowSelection(setOf("a"), {})) { TaskRow(task, remember { Chrome() }, {}, { _, _ -> }) }
        }
        val row = node("task-a")
        assertEquals(true, row.at(SemanticsProperties.Selected))
        assertEquals(null, row.at(SemanticsProperties.StateDescription))
    }

    /** What the eye gets from marks and colours is said, in the row's order; a hold and the swipes are actions. */
    @Test
    fun `a row says its marks and offers its swipes`() {
        val done = ArrayList<String>()
        val task = TaskRow(
            "a", "Send the invoice", done = false, priority = 3, progress = Progress(2, 5), tags = listOf("work"), hasNotes = true, comments = 3, unread = 1, attachments = 2,
            `when` = RowWhen(true, DateFact("2026-12-24", null, 2), "date", "late", repeat = true, calendar = false, bell = true, left = null),
        )
        show {
            CompositionLocalProvider(LocalRowSelection provides RowSelection(toggle = { done += "select $it" })) {
                SwipeRow(task, remember { Chrome() }, { _, _ -> }, actions = SwipeActions(right = SwipeAction("Delete", LocalColors.current.destructive) { done += "delete" })) {
                    TaskRow(task, remember { Chrome() }, {}, { _, _ -> })
                }
            }
        }
        val row = node("task-a")
        val said = words(row)
        assertEquals("$said", listOf("Send the invoice", "Repeats", "Reminder"), said.take(3))
        assertTrue("$said", said[3].startsWith("Deadline "))
        assertEquals("$said", listOf("2/5", "work", "3 comments, 1 new", "Attachments", "Has notes"), said.drop(4))
        assertEquals("Priority: High", row.at(SemanticsProperties.StateDescription))
        val actions = row.at(SemanticsActions.CustomActions)!!
        assertEquals(listOf("Delete", "Select"), actions.map { it.label })
        rule.runOnIdle { actions.forEach { it.action() } }
        assertEquals(listOf("delete", "select a"), done)
        val box = node("check-a")
        assertEquals(listOf("Mark as done"), box.at(SemanticsProperties.ContentDescription))
        assertEquals(ToggleableState.Off, box.at(SemanticsProperties.ToggleableState))
    }
}
