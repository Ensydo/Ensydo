package com.ensydo.nativeapp.screens.area

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.sampleListRoutines
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List as ListIcon
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArrayList

/** An area laid out as a board (View options' Layout): a column per list with its sections inside; a column's heading opens its list. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class AreaBoardComposeTest : NotesComposeTest() {
    /** The core: area Work, a board while the key's look says so. */
    private class Fake : ScreenSource {
        val watched = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watched.add(key)
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? {
            val k = JSONObject(key)
            val board = k.optJSONObject("look")?.optString("layout") == "board"
            return when (k.optString("screen")) {
                "list" -> areaList(board, id = "work", name = "Work")
                "areaBoard" -> areaBoardJson
                else -> null
            }
        }

        override fun send(event: () -> JSONObject) {}
    }

    private val core = Fake()
    private val ui = Chrome()
    private val opened = mutableListOf<String>()

    private fun app() = rule.setContent {
        EnsydoTheme {
            val (list, board) = androidx.compose.runtime.remember { areaModels(core, "work") }
            AreaScreen(list, board, ui, androidx.compose.foundation.lazy.rememberLazyListState(), onOpenList = { opened += it }, onOpenTask = {}, onCheck = { _, _ -> }, onMissing = {}, onDescribe = { _, _ -> }, notesCore = com.ensydo.nativeapp.notes.FakeNotesCore())
        }
    }

    // @feature:areas.board
    @Test
    fun viewOptionsLayOutTheAreaAsABoardWithAColumnPerList() {
        app()
        await { count("area-list-chores") > 0 }
        // View options › Layout › Board: the area's board, its first list's column on the phone's page.
        rule.onNodeWithTag("view-options").performClick()
        await { count("view-layout-board") > 0 }
        rule.onNodeWithTag("view-layout-board").performClick()
        await { count("area-column-site") > 0 }
        assertTrue(core.watched.any { JSONObject(it).optString("screen") == "areaBoard" })
        rule.onNodeWithTag("area-column-open-site").assertIsDisplayed()
        // Its sections inside, each named; its cards with their subtasks.
        rule.onNodeWithTag("area-section-site-sec:d").assertIsDisplayed()
        rule.onNodeWithTag("card-cms").assertIsDisplayed()
        rule.onNodeWithTag("task-sub").assertIsDisplayed()
        // The column's heading opens its list (once View options is closed: its card lies over the board).
        rule.runOnIdle { ui.headerMenu = null }
        rule.onNodeWithTag("area-column-open-site").performClick()
        rule.waitForIdle()
        assertEquals(listOf("site"), opened)
    }

    private fun board(taps: RoutineTaps) = rule.setContent {
        EnsydoTheme {
            AreaBoard(sampleAreaBoard.copy(routines = sampleListRoutines), ui, { opened += it }, {}, { _, _ -> }, Modifier.fillMaxSize(), routineTaps = taps)
        }
    }

    private fun taps(into: MutableList<String>) = RoutineTaps(
        check = { into += "check ${it.id}" },
        open = { into += "open $it" },
        join = { into += "join $it" },
    )

    // The area's own routines are its board's first column (the web's `ListHabits` with the
    // area): on a phone its first page, the first list's column peeking in beside it; a row
    // opens, its check checks in.
    // @feature:areas.board
    @Test
    fun theAreasRoutinesAreItsBoardsFirstPage() {
        val taps = mutableListOf<String>()
        board(taps(taps))
        rule.waitForIdle()
        val routines = rule.onNodeWithTag("habits-column").getBoundsInRoot()
        val first = rule.onNodeWithTag("area-column-site").getBoundsInRoot()
        assertTrue(routines.right <= first.left)
        rule.onAllNodesWithTag("list-habit").assertCountEquals(sampleListRoutines.size)
        rule.onAllNodesWithTag("list-habit")[0].performClick()
        rule.onAllNodesWithTag("habit-check")[0].performClick()
        rule.waitForIdle()
        assertEquals(listOf("open r1", "check r1"), taps)
    }

    // On a tablet the routines' column stands first, the lists' beside it. Without an add (the
    // area screen's: a new routine can't go into an area) its heading has no +.
    // @feature:areas.board
    @Test
    @Config(qualifiers = "w900dp-h915dp-xxhdpi")
    fun onATabletTheRoutinesStandBeforeTheLists() {
        val taps = mutableListOf<String>()
        board(taps(taps))
        rule.waitForIdle()
        val routines = rule.onNodeWithTag("habits-column").getBoundsInRoot()
        val site = rule.onNodeWithTag("area-column-site").getBoundsInRoot()
        val ops = rule.onNodeWithTag("area-column-ops").getBoundsInRoot()
        assertTrue(routines.right <= site.left && site.right <= ops.left)
        rule.onNodeWithTag("list-habits-add").assertDoesNotExist()
        rule.onNodeWithText("Join").performClick()
        rule.waitForIdle()
        assertEquals(listOf("join r5"), taps)
    }

    // Without routines (none, or the filter's Types hides them) the lists' columns start the board.
    // @feature:areas.board
    @Test
    fun withoutRoutinesTheListsStartTheBoard() {
        rule.setContent {
            EnsydoTheme { AreaBoard(sampleAreaBoard, ui, {}, {}, { _, _ -> }, Modifier.fillMaxSize()) }
        }
        rule.onNodeWithTag("habits-column").assertDoesNotExist()
        rule.onNodeWithTag("area-column-site").assertIsDisplayed()
    }

    // The board's round button, as a list's board's: its lists, the first and the last page.
    // @feature:views.jump-menu
    @Test
    fun theJumpMenuTurnsToAListAndToTheEnds() {
        val last = sampleAreaBoard.columns.last().id
        rule.setContent {
            EnsydoTheme {
                AreaBoardPage(
                    PageHead("Work", LucidePaths.ListIcon, LocalColors.current.foreground),
                    ScreenState.Ready(sampleAreaBoard.copy(routines = sampleListRoutines)),
                    ui, androidx.compose.foundation.lazy.rememberLazyListState(), {}, {}, { _, _ -> },
                )
            }
        }
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-first").assertIsNotEnabled()
        rule.onNodeWithTag("jump-column-$last").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("area-column-$last").assertIsDisplayed()
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-column-$last").assertIsSelected()
        rule.onNodeWithTag("jump-last").assertIsNotEnabled()
        rule.onNodeWithTag("jump-first").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-first").assertIsNotEnabled()
    }
}
