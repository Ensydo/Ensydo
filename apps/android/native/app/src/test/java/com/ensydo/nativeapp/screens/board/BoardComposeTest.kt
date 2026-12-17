package com.ensydo.nativeapp.screens.board

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.sampleList
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.Kanban
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** A board's cards open their task, and the column in view is where the bottom bar's + adds. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class BoardComposeTest : NotesComposeTest() {
    private val opened = mutableListOf<String>()
    private val ui = Chrome()

    private fun page() = rule.setContent {
        EnsydoTheme {
            ListContent(
                ScreenState.Ready(sampleList.copy(board = true)),
                emptySet(),
                ui,
                PageHead("Work", LucidePaths.Kanban, LocalColors.current.foreground),
                "route-list",
                rememberLazyListState(),
                { opened += it.id }, { _, _ -> }, {}, {}, {}, {}, {},
                board = ScreenState.Ready(sampleBoard),
            )
        }
    }

    // @feature:board.open-card
    @Test
    fun tappingACardOpensItsTask() {
        page()
        rule.onNodeWithTag("task-n1").performClick()
        rule.waitForIdle()
        assertEquals(listOf("n1"), opened)
    }

    // @feature:board.add-card
    @Test
    fun theColumnInViewIsWhereANewTaskGoes() {
        page()
        rule.waitForIdle()
        assertEquals("", ui.boardSection)
        rule.onNodeWithTag("board").performScrollToIndex(1)
        rule.waitForIdle()
        assertEquals("s1", ui.boardSection)
    }
}
