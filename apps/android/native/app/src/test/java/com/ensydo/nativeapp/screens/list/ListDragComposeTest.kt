package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalListDrop
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.List
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** A row dragged on a list's page (the web's drag): held, it lifts; moved and let go, it drops. */
class ListDragComposeTest : NotesComposeTest() {
    private val drops = mutableListOf<Pair<String, DropSlot>>()

    private fun show(ui: Chrome = Chrome()) = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalListDrop provides ui.listDrop) {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    ListContent(
                        ScreenState.Ready(sampleList),
                        emptySet(),
                        ui,
                        PageHead("Work", LucidePaths.List, LocalColors.current.foreground),
                        "route-list",
                        rememberLazyListState(),
                        {}, { _, _ -> }, {}, {}, {}, {}, {},
                        onDrop = { id, slot -> drops += id to slot },
                    )
                }
            }
        }
    }

    // @feature:tasks.move
    @Test
    fun aRowHeldAndMovedDownDropsIntoASectionBelow() {
        show()
        rule.waitForIdle()
        val headingWas = rule.onNodeWithTag("section-sec:s1").getUnclippedBoundsInRoot().top
        rule.onNodeWithTag("task-n1").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 60f))
            moveBy(Offset(0f, 60f))
        }
        rule.waitForIdle()
        // The rows make room where it would drop (dZMelzwY): the heading it passed moves up into
        // its place; no line.
        rule.onNodeWithTag("drop-line").assertDoesNotExist()
        assertTrue("the heading moved up behind it", rule.onNodeWithTag("section-sec:s1").getUnclippedBoundsInRoot().top < headingWas - 20.dp)
        rule.onNodeWithTag("task-n1").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(1, drops.size)
        assertEquals("n1", drops[0].first)
        assertTrue(drops[0].second.part, drops[0].second.part.startsWith("sec:"))
    }

    // @feature:tasks.move
    @Test
    fun aPinnedRowDoesNotLift() {
        show()
        rule.onNodeWithTag("task-p1").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 120f))
            up()
        }
        rule.waitForIdle()
        assertTrue(drops.isEmpty())
    }

    // @feature:tasks.move
    @Test
    fun aRowHeldOnBrowseMovesOntoTheListLitThere() {
        val moves = mutableListOf<Pair<String, String>>()
        val ui = Chrome()
        ui.listDrop.onMove = { task, list -> moves += task to list }
        // Browse's button and, once Browse is open, another list's row: everywhere, for the test.
        ui.listDrop.browseSlot = Rect(0f, 0f, 1e5f, 1e5f)
        show(ui)
        rule.onNodeWithTag("task-n1").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 60f))
        }
        rule.waitForIdle()
        // On Browse's button the list takes no drop.
        rule.onNodeWithTag("drop-line").assertDoesNotExist()
        assertTrue(ui.listDrop.onSlot)
        // App opens Browse after the dwell; its rows register as it lays them out.
        rule.runOnIdle {
            ui.listDrop.open()
            ui.picks.rects["list:other"] = Rect(0f, 0f, 1e5f, 1e5f)
        }
        rule.onNodeWithTag("task-n1").performTouchInput { moveBy(Offset(0f, 20f)) }
        rule.waitForIdle()
        assertEquals("list:other", ui.picks.lit)
        rule.onNodeWithTag("task-n1").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("n1" to "other"), moves)
        assertTrue(drops.isEmpty())
        assertEquals(null, ui.picks.lit)
    }
}
