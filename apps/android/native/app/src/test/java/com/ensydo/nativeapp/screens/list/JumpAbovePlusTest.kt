package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.toSize
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.board.BoardColumns
import com.ensydo.nativeapp.screens.board.BoardJumpMenu
import com.ensydo.nativeapp.screens.board.BoardModel
import com.ensydo.nativeapp.screens.board.jumpSpot
import com.ensydo.nativeapp.screens.board.sampleBoard
import com.ensydo.nativeapp.ui.Bar
import com.ensydo.nativeapp.ui.BarCardState
import com.ensydo.nativeapp.ui.BarLayer
import com.ensydo.nativeapp.ui.BarShape
import com.ensydo.nativeapp.ui.BarTrial
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalBarShape
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.MessageHost
import com.ensydo.nativeapp.ui.MessagePill
import com.ensydo.nativeapp.ui.Motion
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.plusDropsOn
import com.github.takahirom.roborazzi.captureScreenRoboImage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The jump menu's button above the + ([DevSwitches.JumpAbovePlus], Krb6GrPs), with the bar over the page as in the app. */
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = PHONE)
class JumpAbovePlusTest : NotesComposeTest() {
    private val ui = Chrome()
    private var dev by mutableStateOf(ABOVE)
    private var shape by mutableStateOf(BarShape.Five)
    private var direction by mutableStateOf(LayoutDirection.Ltr)
    private val host = SnackbarHostState()
    private lateinit var state: LazyListState
    private lateinit var scope: CoroutineScope

    private fun page(content: @Composable BoxScope.() -> Unit = { Work() }) {
        ui.plusDropsOn(Route.List("work"))
        rule.setContent {
            CompositionLocalProvider(LocalDev provides dev, LocalMotion provides Motion(reduced = true), LocalLayoutDirection provides direction) {
                EnsydoTheme {
                    CompositionLocalProvider(LocalBarShape provides shape, LocalMotion provides Motion(reduced = true)) {
                        Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                            scope = rememberCoroutineScope()
                            state = rememberLazyListState()
                            content()
                            BarLayer(
                                ui = ui,
                                cards = remember { BarCardState(scope) },
                                current = 1,
                                barAlpha = 1f,
                                barSink = 0f,
                                onPlace = { _, _ -> },
                                onSearchAgain = {},
                                onNewTask = {},
                                onHoldPick = {},
                                browse = {},
                                search = {},
                                places = BarTrial.PLACES,
                                fixed = true,
                            )
                            MessageHost(host, ui, {}) { MessagePill(it.visuals.message, it::dismiss, Modifier.testTag("message")) }
                        }
                    }
                }
            }
        }
        rule.waitForIdle()
    }

    @Composable
    private fun BoxScope.Board(board: BoardModel) {
        val row = rememberLazyListState()
        BoardColumns(board, showDone = false, ui = ui, onOpenTask = {}, onCheck = { _, _ -> }, state = row)
        BoardJumpMenu(board, row, Modifier.align(Alignment.BottomEnd).then(jumpSpot()), ui)
    }

    /** The sample board, its first column longer than the screen. */
    private fun longBoard(): BoardModel {
        val first = sampleBoard.columns.first()
        val card = first.cards.first()
        val cards = List(30) { i -> card.copy(row = card.row.copy(task = card.row.task.copy(id = "long$i", title = "Call number $i"))) }
        return sampleBoard.copy(columns = listOf(first.copy(cards = cards, count = 30)) + sampleBoard.columns.drop(1))
    }

    @Composable
    private fun Work() = ListContent(
        ScreenState.Ready(sampleList), emptySet(), ui, PageHead("Work", LucidePaths.List, LocalColors.current.foreground), "route-list", state,
        {}, { _, _ -> }, {}, {}, {}, {}, {},
    )

    private val Int.px get() = this * rule.density.density
    private fun at(tag: String): Rect = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().let { Rect(it.positionOnScreen, it.size.toSize()) }

    private fun assertAbove(what: String) {
        val button = at("jump-menu-button")
        val plus = at("new-task")
        assertEquals("$what: right edges in line", plus.right, button.right, 1.5f)
        assertEquals("$what: right above", plus.top - 12.px, button.bottom, 1.5f)
    }

    // @feature:views.jump-menu
    @Test
    fun off_its_beside_the_plus_and_on_above_it() {
        dev = DevState()
        page()
        val plus = at("new-task")
        at("jump-menu-button").let {
            assertEquals(plus.left - 12.px - INSET.value.toInt().px, it.right, 1.5f)
            assertEquals(plus.bottom - INSET.value.toInt().px, it.bottom, 1.5f)
        }
        rule.runOnIdle { dev = ABOVE }
        rule.waitForIdle()
        for (s in listOf(BarShape.Five, BarShape.Own, BarShape(five = true, height = Bar.LOWEST), BarShape(five = true, height = Bar.TALLEST))) {
            rule.runOnIdle { shape = s }
            rule.waitForIdle()
            assertAbove("$s")
        }
    }

    // The menu on the button's left, level with it, its ends on the screen.
    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w320dp-h480dp-xhdpi", fontScale = 2f)
    fun on_a_small_phone_with_large_text_the_menu_fits_beside_it() {
        page()
        assertAbove("large text")
        val button = at("jump-menu-button")
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.waitForIdle()
        val panel = at("jump-menu")
        assertTrue("$panel left of $button", panel.right <= button.left && panel.left >= 0)
        assertEquals(button.bottom, panel.bottom, 1.5f)
        rule.onNodeWithTag("jump-bottom").assertIsDisplayed().performClick()
        rule.waitForIdle()
        assertTrue("at the end", !state.canScrollForward)
    }

    // Right to left both are on the left, and the menu opens to the right, where the room is.
    // @feature:views.jump-menu
    @Test
    fun right_to_left_its_the_mirror_image() {
        direction = LayoutDirection.Rtl
        page()
        val button = at("jump-menu-button")
        assertEquals(at("new-task").left, button.left, 1.5f)
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.waitForIdle()
        val panel = at("jump-menu")
        assertTrue("$panel right of $button", panel.left >= button.right && panel.right <= 412.px)
        assertEquals("as wide as ever", 252.px, panel.width, 1.5f)
    }

    // The list's last row can be scrolled clear of it.
    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w412dp-h600dp-xxhdpi")
    fun the_last_row_ends_above_it() {
        page()
        rule.runOnIdle { runBlocking { state.scrollBy(100_000f) } }
        rule.waitForIdle()
        val end = state.layoutInfo.visibleItemsInfo.maxOf { it.offset + it.size }
        val list = at("tasks")
        assertTrue("$end over ${at("jump-menu-button")}", list.top + end <= at("jump-menu-button").top)
    }

    // A message stands beside the +, so the button above it stays; only one as wide as the page moves it aside.
    // @feature:tasks.undo
    @Test
    fun a_message_leaves_it_in_place() {
        page()
        rule.runOnIdle { scope.launch { host.showSnackbar(LONG, duration = SnackbarDuration.Indefinite) } }
        rule.waitForIdle()
        val message = at("message")
        assertAbove("with a message")
        assertTrue("$message clear of it", !message.overlaps(at("jump-menu-button")))
        rule.runOnIdle { ui.plusHere = false }
        rule.waitForIdle()
        rule.onNodeWithTag("jump-menu-button").assertDoesNotExist()
    }

    // The + dragged into the list goes right over its place.
    // @feature:tasks.add-drag-plus
    @Test
    fun it_steps_aside_while_the_plus_is_dragged() {
        page()
        rule.onNodeWithTag("new-task").performTouchInput {
            down(center)
            moveBy(Offset(-100f, -300f))
            moveBy(Offset(-100f, -300f))
        }
        rule.waitForIdle()
        assertTrue("dragged", ui.plus.at != null)
        rule.onNodeWithTag("jump-menu-button").assertDoesNotExist()
        rule.onNodeWithTag("new-task").performTouchInput { cancel() }
        rule.waitForIdle()
        assertAbove("let go")
    }

    // A board's, which goes sideways, is at the same spot.
    // @feature:views.jump-menu
    @Test
    fun a_boards_is_there_too() {
        page { Board(sampleBoard) }
        assertAbove("board")
    }

    // A long column's last card can be scrolled clear of it, as a list's last row.
    // @feature:board.cards
    @Test
    fun a_columns_last_card_ends_above_it() {
        page { Board(longBoard()) }
        rule.onNode(hasScrollToIndexAction() and hasAnyDescendant(hasTestTag("card-long0")) and hasAnyAncestor(hasTestTag("column-none")))
            .performScrollToIndex(29)
        rule.waitForIdle()
        val card = at("card-long29")
        assertTrue("$card over ${at("jump-menu-button")}", card.bottom <= at("jump-menu-button").top)
    }

    // Without the switch it ends above the + and the button beside it.
    // @feature:board.cards
    @Test
    fun a_columns_last_card_ends_above_the_plus() {
        dev = DevState()
        page { Board(longBoard()) }
        for (s in listOf(BarShape.Five, BarShape(five = true, height = Bar.TALLEST))) {
            rule.runOnIdle { shape = s }
            rule.onNode(hasScrollToIndexAction() and hasAnyDescendant(hasTestTag("card-long0").or(hasTestTag("card-long29"))) and hasAnyAncestor(hasTestTag("column-none")))
                .performScrollToIndex(29)
            rule.waitForIdle()
            val card = at("card-long29")
            val top = minOf(at("new-task").top, at("jump-menu-button").top)
            assertTrue("$card over $top", card.bottom <= top - 8.px)
        }
    }

    @Test
    @Config(qualifiers = "w800dp-h1280dp-xhdpi")
    fun a_tablet_has_none() {
        page()
        rule.onNodeWithTag("jump-menu-button").assertDoesNotExist()
    }

    // Pictures ------------------------------------------------------------------------------------------

    @Test
    fun light() {
        page()
        captureScreenRoboImage("screenshots/jump-above-plus-light.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h780dp-night-xxhdpi")
    fun dark_with_its_menu() {
        page()
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.waitForIdle()
        captureScreenRoboImage("screenshots/jump-above-plus-menu-dark.png")
    }

    // The columns' grey ends with their last card, though they could scroll on.
    @Test
    fun board() {
        page { Board(sampleBoard) }
        captureScreenRoboImage("screenshots/jump-above-plus-board.png")
    }

    private companion object {
        val ABOVE = DevState(on = setOf(DevSwitches.JumpAbovePlus.name))
        const val LONG = "Moved “Write the launch announcement for the website” to Studio Nordlicht, This week"
    }
}

/** Low enough that the sample list goes on below it: the button is there only then. */
private const val PHONE = "w412dp-h780dp-xxhdpi"
