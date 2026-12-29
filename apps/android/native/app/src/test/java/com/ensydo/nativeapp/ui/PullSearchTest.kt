package com.ensydo.nativeapp.ui

import android.view.View
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.board.headerFirst
import com.ensydo.nativeapp.screens.board.underHeader
import com.ensydo.nativeapp.notes.PhoneTouch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlinx.coroutines.runBlocking
import org.robolectric.annotation.Config

/** Pull a phone's list down from its top to search (the web's pull-search.ts). */
@Config(qualifiers = "w412dp-h892dp")
class PullSearchTest : NotesComposeTest() {
    @Test
    fun travelIsHalfTheFingerAndArmsAtItsEnd() {
        val pull = PullTravel(arm = 80f)
        assertEquals(100f to false, pull.pull(100f))
        assertEquals(50f, pull.travel)
        // Back up: it takes what brings the travel to 0, the rest is the list's.
        assertEquals(-100f to false, pull.pull(-150f))
        assertEquals(0f, pull.travel)
        assertEquals(0f to false, pull.pull(-10f))
        assertFalse(pull.pull(158f).second)
        assertTrue(pull.pull(2f).second)
        assertEquals(1f, pull.progress)
    }

    private var opened = 0
    private lateinit var state: LazyListState
    private val ui = Chrome()
    private var selecting by mutableStateOf(false)

    private fun list() {
        rule.setContent {
            EnsydoTheme {
                PhoneTouch {
                    CompositionLocalProvider(LocalPullSearch provides (if (selecting) null else ({ opened++ }))) {
                        state = rememberLazyListState()
                        PullSearch(state, ui) {
                            LazyColumn(Modifier.fillMaxSize().testTag("rows"), state) {
                                items(60) { i -> androidx.compose.foundation.layout.Box(Modifier.height(44.dp).testTag("row-$i")) }
                            }
                        }
                    }
                }
            }
        }
    }

    /** The dim, there but invisible until someone pulls, kept TalkBack's finger from every row (1GSQVFon). */
    @Test
    fun aFingerFindsTheRowsUnderTheDim() {
        lateinit var view: View
        rule.setContent {
            view = LocalView.current
            EnsydoTheme {
                CompositionLocalProvider(LocalPullSearch provides { opened++ }) {
                    PullSearch(rememberLazyListState(), ui) { Box(Modifier.fillMaxSize().testTag("rows").clickable { }) }
                }
            }
        }
        rule.waitForIdle()
        rule.assertTouchFinds(view, "rows")
    }

    // @feature:search.open-shortcut
    @Test
    fun pulledAllTheWayItOpensSearch() {
        list()
        rule.onNodeWithTag("rows").performTouchInput { swipeDown(startY = top + 10f, endY = bottom - 10f, durationMillis = 400) }
        rule.waitForIdle()
        assertEquals(1, opened)
    }

    // @feature:search.open-shortcut
    @Test
    fun aShortPullOpensNothing() {
        list()
        rule.onNodeWithTag("rows").performTouchInput { swipeDown(startY = top + 10f, endY = top + 120f, durationMillis = 300) }
        rule.waitForIdle()
        assertEquals(0, opened)
    }

    // @feature:search.open-shortcut
    @Test
    fun aDragThatScrollsUpToTheTopDoesntPull() {
        list()
        rule.runOnIdle { runBlocking { state.scrollToItem(3) } }
        rule.onNodeWithTag("rows").performTouchInput { swipeDown(startY = top + 10f, endY = bottom - 10f, durationMillis = 400) }
        rule.waitForIdle()
        assertEquals(0, state.firstVisibleItemIndex)
        assertEquals(0, opened)
    }

    private lateinit var column: LazyListState

    /** A board's page: its list holds one tall item, a column whose cards scroll on their own. */
    private fun column() {
        rule.setContent {
            EnsydoTheme {
                PhoneTouch {
                    CompositionLocalProvider(LocalPullSearch provides { opened++ }) {
                        state = rememberLazyListState()
                        column = rememberLazyListState()
                        PullSearch(state, ui) {
                            LazyColumn(Modifier.fillMaxSize(), state) {
                                item {
                                    LazyColumn(Modifier.fillParentMaxSize().testTag("cards"), column) {
                                        items(60) { Box(Modifier.height(44.dp)) }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        rule.waitForIdle()
    }

    private fun pullTheColumn() {
        rule.onNodeWithTag("cards").performTouchInput { swipeDown(startY = top + 10f, endY = bottom - 10f, durationMillis = 400) }
        rule.waitForIdle()
    }

    // @feature:search.open-shortcut
    @Test
    fun aBoardsColumnAtItsTopPullsToo() {
        column()
        pullTheColumn()
        assertEquals(1, opened)
    }

    // A board's header that folded and came back in this drag: at the top again, it pulls on, as on a list.
    // @feature:search.open-shortcut
    @Test
    fun aBoardsHeaderFoldedAndBackStillPulls() {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalPullSearch provides { opened++ }) {
                    state = rememberLazyListState()
                    PullSearch(state, ui) {
                        LazyColumn(Modifier.fillMaxSize(), state) {
                            item { Box(Modifier.height(100.dp)) }
                            item { LazyColumn(underHeader(0).headerFirst(state).testTag("cards")) { items(60) { Box(Modifier.height(44.dp)) } } }
                        }
                    }
                }
            }
        }
        rule.waitForIdle()
        rule.onNodeWithTag("cards").performTouchInput {
            down(Offset(width / 2f, 200f * density))
            repeat(8) { moveBy(Offset(0f, -10f * density)) }
        }
        rule.waitForIdle()
        assertTrue("the header folds", state.firstVisibleItemScrollOffset > 0)
        rule.onNodeWithTag("cards").performTouchInput {
            repeat(50) { moveBy(Offset(0f, 10f * density)) }
            up()
        }
        rule.waitForIdle()
        assertEquals(1, opened)
    }

    // A pull before it, at the top, doesn't count for this drag.
    // @feature:search.open-shortcut
    @Test
    fun aBoardsColumnScrolledBackToItsTopDoesntPull() {
        column()
        pullTheColumn()
        rule.runOnIdle { runBlocking { column.scrollToItem(3) } }
        pullTheColumn()
        assertEquals(0, column.firstVisibleItemIndex)
        assertEquals("only the first", 1, opened)
    }

    private var saved = -1

    /** Changes state with the clock stopped: the composition hears of it at the next frame. */
    private fun change(block: () -> Unit) = rule.runOnUiThread {
        block()
        Snapshot.sendApplyNotifications()
    }

    /** Some of the dropped search field is on screen (at rest it's above the top edge). */
    private fun fieldShows() = rule.onNodeWithTag("pull-search").fetchSemanticsNode().boundsInRoot.let { it.bottom > 0f && it.height > 0f }

    /** The page with [peeks] shown on this device before; the clock is the test's. */
    private fun hinted(peeks: Int, page: Any = "inbox") {
        rule.mainClock.autoAdvance = false
        ui.pullHints.read(peeks) { saved = it }
        ui.pullHints.page = page
        list()
        rule.mainClock.advanceTimeByFrame()
    }

    // @feature:search.pull-hint
    @Test
    fun aPageThatOpensShowsThePullForAMoment() {
        hinted(0)
        rule.mainClock.advanceTimeBy(600)
        assertFalse(fieldShows())
        rule.mainClock.advanceTimeBy(700)
        assertTrue(fieldShows())
        assertEquals(1, saved)
        rule.mainClock.advanceTimeBy(1500)
        assertFalse(fieldShows())
        assertEquals(0, opened)
        // Not again on the same page, but on another one.
        change { ui.pullHints.page = "today" }
        rule.mainClock.advanceTimeBy(1300)
        assertEquals(2, saved)
        rule.mainClock.advanceTimeBy(1500)
        change { ui.pullHints.page = "inbox" }
        rule.mainClock.advanceTimeBy(1300)
        assertEquals(2, saved)
        assertFalse(fieldShows())
    }

    // @feature:search.pull-hint
    @Test
    fun afterThreePeeksThereAreNoMore() {
        hinted(PullHints.PEEKS)
        rule.mainClock.advanceTimeBy(1300)
        assertFalse(fieldShows())
        assertEquals(-1, saved)
    }

    // @feature:search.pull-hint
    @Test
    fun pullingToSearchOnceMeansItsLearned() {
        ui.pullHints.read(1) { saved = it }
        pulledAllTheWayItOpensSearch()
        assertEquals(PullHints.PEEKS, saved)
        assertFalse(ui.pullHints.left)
    }

    // @feature:search.pull-hint
    @Test
    fun nothingPeeksUnderACardAndOneShowingGoesAtOnce() {
        ui.searchLifted = true
        hinted(0)
        rule.mainClock.advanceTimeBy(1300)
        assertFalse(fieldShows())
        assertEquals(-1, saved)
        change {
            ui.searchLifted = false
            ui.pullHints.page = "today"
        }
        rule.mainClock.advanceTimeBy(1300)
        assertTrue(fieldShows())
        change { ui.searchLifted = true }
        rule.mainClock.advanceTimeBy(64)
        assertFalse(fieldShows())
    }

    // @feature:search.pull-hint
    @Test
    fun aFingerTakesOverFromThePeek() {
        hinted(0)
        rule.mainClock.advanceTimeBy(1300)
        assertTrue(fieldShows())
        rule.onNodeWithTag("rows").performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, 15f)) }
        }
        rule.mainClock.advanceTimeBy(100)
        assertTrue(fieldShows())
        // Held there: the peek's way back up doesn't take it away.
        rule.mainClock.advanceTimeBy(2000)
        assertTrue(fieldShows())
        rule.onNodeWithTag("rows").performTouchInput { up() }
        rule.mainClock.advanceTimeBy(1000)
        assertFalse(fieldShows())
        assertEquals(0, opened)
    }

    // @feature:search.pull-hint
    @Test
    fun nothingPeeksUnderAFingerNorLaterOnThatOpening() {
        hinted(0)
        // Held on a row: nothing scrolls.
        rule.onNodeWithTag("rows").performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(1300)
        assertFalse(fieldShows())
        rule.onNodeWithTag("rows").performTouchInput { up() }
        // Tasks selected and let go again: the page is composed anew, but wasn't opened.
        change { selecting = true }
        rule.mainClock.advanceTimeBy(300)
        change { selecting = false }
        rule.mainClock.advanceTimeBy(1300)
        assertFalse(fieldShows())
        assertEquals(-1, saved)
        change { ui.pullHints.page = "today" }
        rule.mainClock.advanceTimeBy(1300)
        assertTrue(fieldShows())
    }

    // @feature:search.pull-hint
    @Test
    fun theViewsPeekButSettingsDoesnt() {
        assertEquals(listOf(true, true, true), listOf(Route.Inbox, Route.Today, Route.List("a")).map(::peeksPull))
        assertEquals(List(6) { false }, listOf(Route.Settings, Route.SettingsPage("appearance"), Route.Licenses, Route.Calendars, Route.Groups, Route.Group("g1")).map(::peeksPull))
    }
}
