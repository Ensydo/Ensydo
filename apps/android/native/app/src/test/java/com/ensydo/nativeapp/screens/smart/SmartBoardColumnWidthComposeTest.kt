package com.ensydo.nativeapp.screens.smart

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.today.TodayViewModel
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.PageHead
import kotlinx.coroutines.Dispatchers
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArrayList

/**
 * A smart view's board on a tablet is as wide as its look says (View options' Column width, the
 * web's slider; xzcBUHPB): the core's width, or the slider's while it's dragged; the slider sets
 * the look's own width, kept on the device and in the board's key. Phones page through the
 * columns and offer no slider.
 */
@Config(qualifiers = "w900dp-h915dp-xxhdpi")
class SmartBoardColumnWidthComposeTest : NotesComposeTest() {
    private val model = SmartBoardModel.parse(JSONObject(javaClass.getResource("/smart-board-today.json")!!.readText()))

    private fun wide(width: Int) = model.copy(board = model.board.copy(options = model.board.options.copy(columnWidth = width)))

    private fun page(m: SmartBoardModel, dragged: Int? = null) {
        rule.setContent {
            EnsydoTheme {
                SmartBoardPage(
                    ScreenState.Ready(m), PageHead("Today", emptyList(), Color.Gray), "today", Chrome(), rememberLazyListState(), {}, { _, _ -> }, {},
                    empty = {},
                    columnWidth = dragged,
                )
            }
        }
        rule.waitForIdle()
    }

    /** The first column's width, in dp. */
    private fun firstColumn(): Float {
        val key = model.board.columns.first().key
        val px = rule.onNodeWithTag("column-$key").fetchSemanticsNode().boundsInRoot.width
        return px / rule.density.density
    }

    // @feature:board.column-width
    @Test
    fun theColumnsAreAsWideAsTheBoardsLookSays() {
        page(wide(400))
        assertEquals(400f, firstColumn(), 1f)
    }

    // @feature:board.column-width
    @Test
    fun whileTheSliderIsDraggedTheColumnsFollowIt() {
        page(wide(400), dragged = 280)
        assertEquals(280f, firstColumn(), 1f)
    }

    private fun card(board: Boolean, widths: MutableList<String>) {
        val ui = Chrome().apply { headerMenu = HeaderMenu.View }
        rule.setContent {
            EnsydoTheme {
                SmartViewCard(
                    ui,
                    wide(360).board.options,
                    {},
                    board = board,
                    onLayout = {},
                    onColumnWidth = { widths.add("set $it") },
                    onColumnWidthDrag = { widths.add("drag $it") },
                )
            }
        }
        rule.waitForIdle()
        // (Column width is among More's, as a list's.)
        rule.onNodeWithTag("view-more").performClick()
        rule.waitForIdle()
    }

    // @feature:board.column-width
    @Test
    fun viewOptionsOfferTheBoardsColumnWidth() {
        val widths = mutableListOf<String>()
        card(board = true, widths)
        rule.onNodeWithText("Column width · 360 px").assertExists()
        rule.onNodeWithTag("view-column-width").performSemanticsAction(SemanticsActions.SetProgress) { it(400f) }
        rule.waitForIdle()
        assertEquals(listOf("drag 400", "set 400"), widths)
    }

    // @feature:board.column-width
    @Test
    fun aListHasNoColumnWidth() {
        card(board = false, mutableListOf())
        assertEquals(0, count("view-column-width"))
    }

    // @feature:board.column-width
    @Test
    @Config(qualifiers = "w400dp-h800dp-xxhdpi")
    fun aPhonePagesThroughTheColumnsAndOffersNoWidth() {
        card(board = true, mutableListOf())
        assertEquals(0, count("view-column-width"))
    }

    private class Fake : ScreenSource {
        val watched = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watched.add(key)
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? = null

        override fun send(event: () -> JSONObject) {}
    }

    private class Kept : SmartLookStore {
        val saved = CopyOnWriteArrayList<ListLook>()

        override fun look(view: SmartView) = ListLook(layout = "board", defaultColumnWidth = 360)

        override fun saveLook(view: SmartView, look: ListLook) {
            saved.add(look.kept())
        }
    }

    // @feature:board.column-width
    @Test
    fun theSliderSetsTheBoardsOwnWidthKeptOnTheDevice() {
        val screens = Fake()
        val kept = Kept()
        val vm = TodayViewModel(screens, looks = kept, io = Dispatchers.Default)
        vm.allowBoard(true)
        await { screens.watched.contains(SmartView.Today.boardKey(ListLook(defaultColumnWidth = 360))) }
        vm.dragColumnWidth(9000)
        assertEquals(640, vm.columnWidth.value)
        vm.setColumnWidth(480)
        assertEquals(480, vm.columnWidth.value)
        await { screens.watched.contains(SmartView.Today.boardKey(ListLook(columnWidth = 480, defaultColumnWidth = 360))) }
        await { kept.saved.isNotEmpty() }
        // Kept: the board's own width (the device's is the lists' to keep).
        assertEquals(ListLook(layout = "board", columnWidth = 480), kept.saved.last())
    }
}
