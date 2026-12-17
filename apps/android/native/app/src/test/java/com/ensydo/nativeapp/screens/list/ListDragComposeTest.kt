package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** A row dragged on a list's page (the web's drag): held, it lifts; moved and let go, it drops. */
class ListDragComposeTest : NotesComposeTest() {
    private val drops = mutableListOf<Triple<String, String, Int>>()

    private fun show() = rule.setContent {
        EnsydoTheme {
            val ui = remember { Chrome() }
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                ListContent(
                    ScreenState.Ready(sampleList),
                    emptySet(),
                    ui,
                    PageHead("Work", LucidePaths.List, LocalColors.current.foreground),
                    "route-list",
                    rememberLazyListState(),
                    {}, { _, _ -> }, {}, {}, {}, {}, {},
                    onDrop = { id, part, to -> drops += Triple(id, part, to) },
                )
            }
        }
    }

    // @feature:tasks.move
    @Test
    fun aRowHeldAndMovedDownDropsIntoASectionBelow() {
        show()
        rule.onNodeWithTag("task-n1").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 60f))
            moveBy(Offset(0f, 60f))
        }
        rule.waitForIdle()
        rule.onNodeWithTag("drop-line").assertExists()
        rule.onNodeWithTag("task-n1").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(1, drops.size)
        assertEquals("n1", drops[0].first)
        assertTrue(drops[0].second, drops[0].second.startsWith("sec:"))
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
}
