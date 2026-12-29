package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.area.AreaListContent
import com.ensydo.nativeapp.screens.area.sampleAreaList
import com.ensydo.nativeapp.screens.bins.BinContent
import com.ensydo.nativeapp.screens.bins.sampleTrash
import com.ensydo.nativeapp.screens.history.ActivityActions
import com.ensydo.nativeapp.screens.history.ActivityContent
import com.ensydo.nativeapp.screens.history.CompletedContent
import com.ensydo.nativeapp.screens.history.DraftsContent
import com.ensydo.nativeapp.screens.history.sampleActivity
import com.ensydo.nativeapp.screens.history.sampleCompleted
import com.ensydo.nativeapp.screens.history.sampleDrafts
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListPart
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.SectionActions
import com.ensydo.nativeapp.screens.list.sampleDoneList
import com.ensydo.nativeapp.screens.list.sampleList
import com.ensydo.nativeapp.screens.reminders.ReminderActions
import com.ensydo.nativeapp.screens.reminders.RemindersContent
import com.ensydo.nativeapp.screens.reminders.sampleReminders
import com.ensydo.nativeapp.screens.routines.RoutinesContent
import com.ensydo.nativeapp.screens.routines.sampleRoutines
import com.ensydo.nativeapp.screens.today.TodayContent
import com.ensydo.nativeapp.screens.today.sampleToday
import com.ensydo.nativeapp.screens.today.sampleTodayWithRoutines
import com.ensydo.nativeapp.screens.upcoming.UpcomingContent
import com.ensydo.nativeapp.screens.upcoming.sampleUpcoming
import com.ensydo.nativeapp.screens.updates.UpdatesActions
import com.ensydo.nativeapp.screens.updates.UpdatesContent
import com.ensydo.nativeapp.screens.updates.sampleUpdates
import com.ensydo.nativeapp.screens.view.ViewPageContent
import com.ensydo.nativeapp.screens.view.sampleTagView
import com.ensydo.nativeapp.screens.view.viewEmpty
import com.ensydo.nativeapp.screens.view.viewHead
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The lists' side margin, set in Settings › Developer ([DevSwitches.ListMargin], nmQasenk): the same on every page with a list. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class ListMarginTest : NotesComposeTest() {
    private var dev by mutableStateOf(DevState())
    private val ui = Chrome()
    private lateinit var state: LazyListState

    private fun page(content: @Composable (LazyListState) -> Unit) {
        rule.setContent {
            CompositionLocalProvider(LocalDev provides dev, LocalMotion provides Motion(reduced = true)) {
                EnsydoTheme {
                    Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                        state = rememberLazyListState()
                        content(state)
                    }
                }
            }
        }
        rule.waitForIdle()
    }

    private fun margin(dp: Int, vararg more: String) {
        rule.runOnIdle { dev = DevState(on = more.toSet()).withValue(DevSwitches.ListMargin, dp) }
        rule.waitForIdle()
    }

    private val Int.px get() = this * rule.density.density
    private fun bounds(tag: String): Rect = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot

    /** From the leftmost to the rightmost of what's in the list. */
    private fun rows(): ClosedFloatingPointRange<Float> {
        fun all(n: SemanticsNode): List<SemanticsNode> = n.children.flatMap { listOf(it) + all(it) }
        val found = all(rule.onNodeWithTag("tasks", useUnmergedTree = true).fetchSemanticsNode()).map { it.boundsInRoot }.filter { it.width > 0f && it.height > 0f }
        assertTrue("the page has rows", found.isNotEmpty())
        return found.minOf { it.left }..found.maxOf { it.right }
    }

    private fun follows(name: String) {
        margin(16)
        val usual = rows()
        for (dp in listOf(17, 24, 32)) {
            margin(dp)
            val now = rows()
            assertEquals("$name, left at $dp", usual.start + (dp - 16).px, now.start, 1.5f)
            assertEquals("$name, right at $dp", usual.endInclusive - (dp - 16).px, now.endInclusive, 1.5f)
        }
    }

    @Composable
    private fun Work(state: LazyListState, model: ListModel = sampleDoneList) = ListContent(
        ScreenState.Ready(model), setOf("s2"), ui, PageHead("Work", LucidePaths.List, LocalColors.current.violet500), "route-list", state,
        {}, { _, _ -> }, {}, {}, {}, {}, {},
        sections = SectionActions({ _, _ -> }, { _, _ -> }, {}),
    )

    @Test
    fun aListFollows() = page { Work(it) }.also { follows("a list") }

    @Test
    fun anAreasListFollows() = page { AreaListContent(sampleAreaList, ui, it) }.also { follows("an area") }

    @Test
    fun todayFollows() = page { TodayContent(ScreenState.Ready(sampleToday), ui, it, {}, { _, _ -> }, now = 0) }.also { follows("Today") }

    @Test
    fun upcomingFollows() = page { UpcomingContent(ScreenState.Ready(sampleUpcoming), ui, it, {}, { _, _ -> }) }.also { follows("Upcoming") }

    @Test
    fun aViewFollows() = page {
        val kind = Route.ViewKind.Anytime
        ViewPageContent(ScreenState.Ready(sampleTagView.copy(kind = kind.key)), viewHead(kind), viewEmpty(kind), Route.View(kind).tag, ui, it, {}, { _, _ -> }, onView = {})
    }.also { follows("a view") }

    @Test
    fun routinesFollow() = page { RoutinesContent(ScreenState.Ready(sampleRoutines), ui, it) {} }.also { follows("Routines") }

    @Test
    fun remindersFollow() = page { RemindersContent(ScreenState.Ready(sampleReminders), "11:00", ui, it, ReminderActions()) }.also { follows("Reminders") }

    @Test
    fun updatesFollow() = page { UpdatesContent(ScreenState.Ready(sampleUpdates), ui, it, UpdatesActions()) }.also { follows("Updates") }

    @Test
    fun draftsFollow() = page { DraftsContent(ScreenState.Ready(sampleDrafts), ui, it, { _, _ -> }, {}) }.also { follows("Drafts") }

    @Test
    fun completedFollows() = page { CompletedContent(ScreenState.Ready(sampleCompleted), ui, it, {}, { _, _ -> }, {}, {}, {}) }.also { follows("Completed") }

    @Test
    fun theBinFollows() = page { BinContent(Route.Trash, ScreenState.Ready(sampleTrash), ui, it, {}, {}, {}) }.also { follows("the bin") }

    /** Its filters scroll from edge to edge; the first of them stands with the rows. */
    @Test
    fun activityFollows() {
        page { ActivityContent(ScreenState.Ready(sampleActivity), "", ui, it, ActivityActions()) }
        margin(32)
        assertEquals(16.px, bounds("history-filters").left, 1.5f)
    }

    /** Every header leaves the rows to the margin and keeps its own place. */
    @Test
    fun underEveryHeader() {
        page { Work(it) }
        for (look in listOf("off") + DevSwitches.ListHeader.options) {
            margin(16, "list-header=$look")
            val row = bounds("task-n1")
            val title = bounds("list-title")
            margin(32, "list-header=$look")
            assertEquals("$look, a row", row.left + 16.px, bounds("task-n1").left, 1.5f)
            assertEquals("$look, a row's end", row.right - 16.px, bounds("task-n1").right, 1.5f)
            assertEquals("$look, the title", title.left, bounds("list-title").left, 1.5f)
        }
    }

    /** Today's circles start with the rows and scroll on under the screen's edge. */
    // @feature:habits.today-strip
    @Test
    fun todaysCirclesStartWithTheRows() {
        page { TodayContent(ScreenState.Ready(sampleTodayWithRoutines), ui, it, {}, { _, _ -> }, now = 0, onAllRoutines = {}) }
        fun first() = rule.onAllNodes(hasTestTag("routine-circle"), useUnmergedTree = true).fetchSemanticsNodes().first().boundsInRoot.left
        margin(16)
        val usual = first()
        margin(32)
        // (Its cell may be a little narrower, and the circle is in the cell's middle.)
        assertTrue("$usual, ${first()}", first() in usual + 10.px..usual + 17.px)
    }

    /** The heading that stays under the header is where the list's own was. */
    @Test
    fun theTitleThatStaysFollows() {
        page { Work(it) }
        fun name() = rule.onAllNodes(hasText("This week"), useUnmergedTree = true).fetchSemanticsNodes().minOf { it.boundsInRoot.left }
        for (groups in listOf("off", "B", "D")) {
            margin(16, "list-groups=$groups")
            rule.runOnIdle { state.dispatchRawDelta(-5000f) }
            rule.runOnIdle { state.dispatchRawDelta(330.px) }
            rule.waitForIdle()
            rule.onNodeWithTag("stuck-head", useUnmergedTree = true).assertExists()
            val usual = name()
            margin(32, "list-groups=$groups")
            assertEquals(groups, usual + 16.px, name(), 1.5f)
        }
    }

    /** + over the list: its outline is as wide as the rows. */
    // @feature:tasks.add-drag-plus
    @Test
    fun theOutlineOfTheDraggedPlusFollows() {
        ui.plusDropsOn(Route.List("work"))
        fun row(id: String) = PartRow(TaskRow(id, id, false, "work"), 0, plus = true)
        page { Work(it, sampleList.copy(parts = listOf(ListPart("sec:s1", PartHead.Section("s1", "This week", first = true), listOf(row("a"), row("b")), 2)))) }
        margin(32)
        val at = bounds("task-b")
        rule.runOnIdle { ui.plus.at = Offset(at.center.x, at.top + 2f) }
        rule.waitForIdle()
        val row = bounds("task-b")
        val outline = bounds("plus-drop")
        assertEquals(row.left, outline.left, 1.5f)
        assertEquals(row.right, outline.right, 1.5f)
        rule.runOnIdle { ui.plus.at = null }
    }
}
