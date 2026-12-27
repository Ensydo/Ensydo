package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.routines.GroupHead
import com.ensydo.nativeapp.screens.routines.RoutinesContent
import com.ensydo.nativeapp.screens.routines.sampleRoutines
import com.ensydo.nativeapp.screens.today.TodayContent
import com.ensydo.nativeapp.screens.today.sampleToday
import com.ensydo.nativeapp.screens.today.sampleTodayByPriority
import com.ensydo.nativeapp.screens.upcoming.UpcomingContent
import com.ensydo.nativeapp.screens.upcoming.UpcomingModel
import com.ensydo.nativeapp.screens.upcoming.coreRange
import com.ensydo.nativeapp.screens.upcoming.headStarts
import com.ensydo.nativeapp.screens.upcoming.sampleUpcoming
import com.ensydo.nativeapp.screens.view.ViewPageContent
import com.ensydo.nativeapp.screens.view.sampleTagView
import com.ensydo.nativeapp.screens.view.tagEmpty
import com.ensydo.nativeapp.screens.view.tagHead
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A page's groups fold under their headings, as the web's `TaskGroups`, by the web's keys (Z7G98xrG). */
class FoldGroupsComposeTest : NotesComposeTest() {
    private var folds by mutableStateOf(emptySet<String>())
    private val toggle = { key: String -> folds = if (key in folds) folds - key else folds + key }
    private val expands = SemanticsMatcher.keyIsDefined(SemanticsActions.Expand)
    private val collapses = SemanticsMatcher.keyIsDefined(SemanticsActions.Collapse)

    private fun shown(title: String) = rule.onAllNodes(hasText(title)).fetchSemanticsNodes().size

    private fun group(kind: String, date: String? = null, priority: Int = 0, tag: String? = null, listId: String? = null) =
        PartHead.Group(kind, date, 0, priority, tag, null, listId)

    // @feature:views.sort-group
    @Test
    fun aGroupsKeyIsTheWebs() {
        fun key(head: PartHead?) = groupFoldKey("today", "due", head)
        assertEquals("today:due:pinned", key(PartHead.Pinned))
        assertEquals("today:due:overdue", key(group("overdue")))
        assertEquals("today:due:2026-12-17", key(group("day", date = "2026-12-17")))
        assertEquals("today:due:none", key(group("noDate")))
        assertEquals("today:due:p3", key(group("priority", priority = 3)))
        assertEquals("today:due:#büro", key(group("tag", tag = "Bu\u0308ro")))
        assertEquals("today:due:no-tag", key(group("noTag")))
        assertEquals("today:due:l1", key(group("list", listId = "l1")))
        assertNull(key(PartHead.Completed))
        assertNull(key(PartHead.Section("s", "Later")))
        assertNull(key(null))
    }

    // @feature:views.sort-group
    @Test
    fun todaysGroupsHaveTheWebsKeysAndKeepTheirCount() {
        assertEquals(
            listOf("today:list:pinned", "today:list:overdue", "today:list:inbox", "today:list:work", "today:list:evening", null),
            sampleToday.groups.map(sampleToday::foldKey),
        )
        assertEquals(
            listOf("today:priority:p3", "today:priority:p0", "today:priority:evening", "today:priority:overdue"),
            sampleTodayByPriority.groups.map(sampleTodayByPriority::foldKey),
        )
        val folded = sampleToday.folded(setOf("today:list:inbox", "today:due:overdue"))
        assertEquals(listOf(1, 1, 0, 1, 1, 1), folded.groups.map { it.rows.size })
        assertEquals(sampleToday.groups.map { it.rows.size }, folded.groups.map { it.size })
        assertTrue(folded.groups[2].folded)
    }

    // @feature:views.sort-group
    @Test
    fun aPageWithEverythingFoldedIsNotEmpty() {
        val m: UpcomingModel = sampleUpcoming
        val folded = m.folded(m.parts.mapNotNull(m::foldKey).toSet())
        assertTrue(folded.parts.all { it.rows.isEmpty() && it.folded })
        assertFalse(folded.empty)
    }

    /** The rows below a folded group are still asked for from the core by their own place. */
    // @feature:views.sort-group
    @Test
    fun aFoldedGroupKeepsTheRowsPlacesBelowIt() {
        val first = sampleUpcoming.parts.indexOfFirst { it.rows.size > 1 }
        val m = sampleUpcoming.copy(parts = sampleUpcoming.parts.mapIndexed { i, p -> p.copy(at = i * 10) })
        val folded = m.folded(setOf(m.foldKey(m.parts[first])!!))
        val below = folded.parts[first + 1]
        val row = headStarts(folded).first { it.second == below.key }.first + 1
        assertEquals((first + 1) * 10..(first + 1) * 10, coreRange(folded, row, row))
        assertNull(coreRange(folded, headStarts(folded).first { it.second == folded.parts[first].key }.first, row - 1))
    }

    // @feature:views.sort-group
    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun aTapBeforeTheKeptFoldsAreReadWins() = runTest {
        val store = MemFolds(setOf("a", "b"))
        val kept = KeptFolds(store, this, StandardTestDispatcher(testScheduler))
        kept.toggle("c")
        assertEquals(setOf("c"), kept.folded.value)
        advanceUntilIdle()
        assertEquals(setOf("a", "b", "c"), kept.folded.value)
        kept.toggle("a")
        advanceUntilIdle()
        assertEquals(setOf("b", "c"), kept.folded.value)
        assertEquals(setOf("b", "c"), store.keys)
    }

    /** Two tags' pages share their groups' keys: one's tap folds the other's, also one that hasn't read yet. */
    // @feature:views.sort-group
    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun openPagesFoldTogether() = runTest {
        val store = MemFolds(setOf("a"), MutableSharedFlow(extraBufferCapacity = 16))
        val io = StandardTestDispatcher(testScheduler)
        val one = KeptFolds(store, backgroundScope, io)
        val two = KeptFolds(store, backgroundScope, io)
        testScheduler.runCurrent()
        one.toggle("b")
        two.toggle("a")
        testScheduler.runCurrent()
        assertEquals(setOf("b"), one.folded.value)
        assertEquals(setOf("b"), two.folded.value)
        assertEquals(setOf("b"), store.keys)
    }

    // @feature:views.sort-group
    // @feature:views.today
    @Test
    fun todaysHeadingsFoldTheirTasks() {
        rule.setContent {
            EnsydoTheme { TodayContent(ScreenState.Ready(sampleToday), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> }, folded = folds, onToggleFold = toggle) }
        }
        rule.onNode(hasTestTag("section-overdue") and inSight).assert(collapses).performClick()
        await { shown("Send the invoice") == 0 }
        assertEquals(setOf("today:list:overdue"), folds)
        assertEquals(1, shown("Call the dentist"))
        rule.onNode(hasTestTag("section-overdue") and inSight).assert(expands).performClick()
        await { shown("Send the invoice") == 1 }
        assertEquals(emptySet<String>(), folds)
    }

    // @feature:views.sort-group
    // @feature:views.upcoming
    @Test
    fun upcomingsDaysFoldTheirTasks() {
        folds = setOf("upcoming:due:2026-12-17")
        rule.setContent {
            EnsydoTheme { UpcomingContent(ScreenState.Ready(sampleUpcoming), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> }, foldedGroups = folds, onToggleFold = toggle) }
        }
        assertEquals(0, shown("Call the dentist"))
        rule.onNodeWithTag("section-day:2026-12-17").assert(expands).performClick()
        await { shown("Call the dentist") == 1 }
    }

    // @feature:views.sort-group
    // @feature:tags.view
    @Test
    fun aViewsGroupsFoldTheirTasks() {
        val m = sampleTagView.copy(
            options = sampleTagView.options.copy(group = "priority"),
            parts = listOf(ListPart("priority:3", group("priority", priority = 3), sampleTagView.parts[0].rows, 3), sampleTagView.parts[1]),
        )
        rule.setContent {
            EnsydoTheme {
                ViewPageContent(
                    ScreenState.Ready(m), tagHead("work"), tagEmpty(), "route-tag", remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> },
                    folded = folds, onToggleFold = toggle,
                )
            }
        }
        rule.onNode(hasTestTag("section-priority:3") and inSight).assert(collapses).performClick()
        await { shown("Send the invoice") == 0 }
        assertEquals(setOf("tag:priority:p3"), folds)
        // Completed doesn't fold.
        assertEquals(1, shown("Book the meeting room"))
        rule.onNode(hasTestTag("section-priority:3") and inSight).assert(expands).performClick()
        await { shown("Send the invoice") == 1 }
    }

    // @feature:habits.categories
    @Test
    fun aCategoryFoldsItsRoutinesAndKeepsItsCount() {
        val g = sampleRoutines.groups.first { it.head is GroupHead.Category }
        rule.setContent {
            EnsydoTheme { RoutinesContent(ScreenState.Ready(sampleRoutines), remember { Chrome() }, rememberLazyListState(), folded = folds, onToggleFold = toggle) {} }
        }
        val name = (g.head as GroupHead.Category).name
        val head = hasTestTag("routine-group-head") and hasText(name)
        val row = hasText(g.routines[0].name)
        rule.onNode(head).assert(collapses).performClick()
        await { rule.onAllNodes(row).fetchSemanticsNodes().isEmpty() }
        assertEquals(setOf(g.key), folds)
        rule.onNode(head and hasText(g.routines.size.toString())).assert(expands).performClick()
        await { rule.onAllNodes(row).fetchSemanticsNodes().isNotEmpty() }
    }
}
