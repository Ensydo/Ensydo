package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.key
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.today.TodayContent
import com.ensydo.nativeapp.screens.today.sampleToday
import com.ensydo.nativeapp.screens.today.sampleTodayWithRoutines
import com.ensydo.nativeapp.screens.today.TodayModel
import com.ensydo.nativeapp.screens.today.roomAbove
import com.ensydo.nativeapp.screens.today.sampleTodayByDay
import com.ensydo.nativeapp.screens.today.todaySectionAt
import com.ensydo.nativeapp.screens.today.todaySectionOf
import com.ensydo.nativeapp.screens.upcoming.UpcomingContent
import com.ensydo.nativeapp.screens.upcoming.sampleUpcoming
import com.ensydo.nativeapp.screens.view.ViewPageContent
import com.ensydo.nativeapp.screens.view.sampleTagView
import com.ensydo.nativeapp.screens.view.viewEmpty
import com.ensydo.nativeapp.screens.view.viewHead
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Motion
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.SECTION_GAP
import com.ensydo.nativeapp.ui.lucide.List
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config
import androidx.compose.ui.unit.dp

/** The room that parts one group from the last isn't above a page's first heading, where there's nothing to part (VlLMJCWB). */
class FirstHeadingComposeTest : NotesComposeTest() {
    private lateinit var state: LazyListState
    private var page by mutableStateOf<@Composable () -> Unit>({})
    private var shown = 0

    private fun show(content: @Composable () -> Unit) {
        if (shown++ == 0) rule.setContent {
            EnsydoTheme {
                // (The plain list, whose gap is [SECTION_GAP].)
                CompositionLocalProvider(LocalDev provides DevState(), LocalMotion provides Motion(reduced = true)) { key(page) { state = rememberLazyListState(); page() } }
            }
        }
        page = content
        rule.waitForIdle()
    }

    /** From the page's header to the title of [section] in the list. */
    private fun above(section: String): Int {
        val title = rule.onAllNodes(hasTestTag(section) and !hasAnyAncestor(hasTestTag("stuck-head"))).fetchSemanticsNodes().single().positionInRoot.y
        val header = state.layoutInfo.visibleItemsInfo.first { it.key == "header" }
        return title.toInt() - header.offset - header.size
    }

    /** From the end of the item [before] to the title of [section]. */
    private fun gap(before: String, section: String): Int {
        val header = state.layoutInfo.visibleItemsInfo.first { it.key == "header" }
        val item = state.layoutInfo.visibleItemsInfo.first { it.key == before }
        return above(section) + header.offset + header.size - item.offset - item.size
    }

    private val room get() = with(rule.density) { SECTION_GAP.roundToPx() }

    private fun list(model: ListModel) = show {
        ListContent(ScreenState.Ready(model), emptySet(), Chrome(), PageHead("Work", LucidePaths.List, androidx.compose.ui.graphics.Color.Red), "route-list", state, {}, { _, _ -> }, {}, {}, {}, {}, {}, notesCore = FakeNotesCore())
    }

    // @feature:views.sort-group
    @Test
    fun aListsFirstHeadingHasNoGapAboveItAndTheOthersDo() {
        list(sampleList)
        assertEquals(0, above("section-pinned"))
        assertEquals(room, gap("none/n1", "section-sec:s1"))
        // Without Pinned and loose tasks, its first section is the first; the core's empty part before it says nothing.
        list(sampleList.copy(parts = listOf(ListPart("none", null, emptyList(), 0)) + sampleList.parts.drop(2)))
        assertEquals(0, above("section-sec:s1"))
        assertEquals(room, gap("sec:s1/a3", "section-sec:s2"))
        // The routines come first: a gap after them.
        list(sampleList.copy(routines = sampleTodayWithRoutines.routines, parts = sampleList.parts.drop(2)))
        assertEquals(0, above("habits-heading"))
        assertEquals(room, gap("routines/" + sampleTodayWithRoutines.routines.last().id, "section-sec:s1"))
    }

    /** What a card above the list says isn't its heading's: the room parts the two. */
    // @feature:onboarding.tour
    @Test
    fun aCardAboveTheFirstHeadingKeepsItsRoom() {
        list(sampleList.copy(tour = true, parts = sampleList.parts.drop(2)))
        assertEquals(room, gap("filters", "section-sec:s1"))
    }

    /** Today's section starts at its title: the first one's at its item's top, the others' below their room. */
    // @feature:views.jump-menu
    @Test
    fun todaysSectionStartsAtItsTitle() {
        show { TodayContent(ScreenState.Ready(sampleToday), Chrome(), state, {}, { _, _ -> }) }
        val items = state.layoutInfo.visibleItemsInfo
        val roomOf = { k: String -> if (k == "pinned") 0 else room }
        fun at(line: Int) = todaySectionAt(items, line, roomOf) { todaySectionOf(sampleToday, it) }
        val pinned = items.first { it.key == "head:pinned" }.offset
        val overdue = items.first { it.key == "head:overdue" }.offset
        assertEquals(null, at(pinned - 1))
        assertEquals("pinned", at(pinned))
        assertEquals("pinned", at(overdue + room - 1))
        assertEquals("overdue", at(overdue + room))
    }

    // @feature:views.sort-group
    @Test
    fun aViewsUpcomingsAndTodaysFirstHeadingHasNoGapAboveIt() {
        val first = sampleTagView.copy(parts = listOf(ListPart("pinned", PartHead.Pinned, sampleTagView.parts[0].rows, 3)) + sampleTagView.parts.drop(1))
        show { ViewPageContent(ScreenState.Ready(first), viewHead(Route.ViewKind.Anytime), viewEmpty(Route.ViewKind.Anytime), "route-anytime", Chrome(), state, {}, { _, _ -> }) }
        assertEquals(0, above("section-pinned"))
        assertEquals(room, gap("pinned/" + first.parts[0].rows.last().task.id, "section-done"))

        show { UpcomingContent(ScreenState.Ready(sampleUpcoming), Chrome(), state, {}, { _, _ -> }) }
        assertEquals(0, above("section-pinned"))
        assertEquals(room, gap("pinned/" + sampleUpcoming.parts[0].rows.last().task.id, "section-overdue"))

        show { TodayContent(ScreenState.Ready(sampleToday), Chrome(), state, {}, { _, _ -> }) }
        assertEquals(0, above("section-pinned"))
        assertEquals(room, gap("pinned/p1", "section-overdue"))
        // The routines first: the groups under them keep theirs.
        show { TodayContent(ScreenState.Ready(sampleTodayWithRoutines), Chrome(), state, {}, { _, _ -> }) }
        assertEquals(room, gap("routines/" + sampleTodayWithRoutines.routines.last().id, "section-pinned"))
    }

    /** The same room above each of Today's headings, whatever stands above it; the Schedule's too, under Get started (I5wEEUt3). */
    // @feature:habits.today-strip
    @Test
    @Config(qualifiers = "w412dp-h1400dp-xhdpi")
    fun everyHeadingOfTodayHasTheSameRoom() {
        val events = TodayModel.parse(JSONObject(javaClass.getResource("/today-events.json")!!.readText())).events
        val model = sampleTodayByDay.copy(events = events, routines = sampleTodayWithRoutines.routines)
        show { TodayContent(ScreenState.Ready(model), Chrome(), state, {}, { _, _ -> }, onAllRoutines = {}) }
        assertEquals(0, above("section-schedule"))
        assertEquals(room, gap("event:" + events.rows.last().key, "routines-all"))
        assertEquals(room, gap("pinned/p1", "section-overdue"))
        assertEquals(room, gap("overdue/o1", "section-day:2026-12-16"))
        assertEquals(room, gap("day:2026-12-16/t1", "section-evening"))
        assertEquals(room, gap("evening/e1", "section-done"))

        assertEquals(SECTION_GAP, roomAbove(model, "schedule", noneDue = false, topped = true))
        assertEquals(0.dp, roomAbove(model, "schedule", noneDue = false, topped = false))
    }
}
