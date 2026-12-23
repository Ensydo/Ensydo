package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextReplacement
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import kotlinx.coroutines.flow.MutableSharedFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A section heading's ⋯ (wACw0oRv): what each choice sends; the core does the rest. */
class SectionMenuComposeTest : NotesComposeTest() {
    private val sent = mutableListOf<String>()
    private val made = MutableSharedFlow<String?>(extraBufferCapacity = 1)
    private val actions = SectionActions(
        rename = { id, name -> sent += "rename $id $name" },
        move = { id, up -> sent += "move $id ${if (up) "up" else "down"}" },
        delete = { id -> sent += "delete $id" },
        add = { beside, before, name -> sent += "add $beside $before $name" },
        added = made,
    )
    private val ui = Chrome()
    private lateinit var state: LazyListState

    private fun page(model: ListModel = sampleList) = rule.setContent {
        EnsydoTheme {
            state = rememberLazyListState()
            ListContent(
                ScreenState.Ready(model),
                emptySet(),
                ui,
                PageHead("Work", LucidePaths.List, LocalColors.current.foreground),
                "route-list",
                state,
                {}, { _, _ -> }, {}, {}, {}, {}, {},
                sections = actions,
            )
        }
    }

    /** Opens section [id]'s ⋯ (the page has s1, s2 and s3), scrolled to. */
    private fun open(id: String) {
        rule.onNodeWithTag("tasks").performScrollToNode(hasTestTag("section-menu-$id"))
        // (a stuck heading's copy is drawn over its row: either opens the same menu)
        rule.onAllNodesWithTag("section-menu-$id")[0].performClick()
        rule.waitForIdle()
    }

    // @feature:sections.manage
    @Test
    fun the_menu_moves_and_deletes_a_section() {
        page()
        open("s2")
        rule.onNodeWithTag("section-move-up").performClick()
        rule.waitForIdle()
        open("s2")
        rule.onNodeWithTag("section-move-down").performClick()
        rule.waitForIdle()
        open("s2")
        rule.onNodeWithTag("section-delete").performClick()
        assertEquals(listOf("move s2 up", "move s2 down", "delete s2"), sent)
    }

    // @feature:sections.manage
    @Test
    fun the_first_section_cant_go_up_nor_the_last_down() {
        page()
        open("s1")
        rule.onNodeWithTag("section-menu-sheet").assertExists()
        rule.onNodeWithTag("section-move-up").assertDoesNotExist()
        // (adding beside is a board column's: a list's sections are added from the header)
        rule.onNodeWithTag("section-add-left").assertDoesNotExist()
        rule.onNodeWithTag("section-move-down").assertExists()
        rule.onNodeWithTag("section-delete").performClick()
        rule.waitForIdle()
        open("s3")
        rule.onNodeWithTag("section-move-up").assertExists()
        rule.onNodeWithTag("section-move-down").assertDoesNotExist()
    }

    // @feature:sections.manage
    @Test
    fun rename_edits_the_name_in_the_heading() {
        page()
        open("s1")
        rule.onNodeWithTag("section-rename").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("section-name-field").performTextReplacement("Next week")
        rule.onNodeWithTag("section-name-field").performImeAction()
        rule.waitForIdle()
        rule.onNodeWithTag("section-name-field").assertDoesNotExist()
        assertEquals(listOf("rename s1 Next week"), sent)
    }

    // + held's Section (the web's `listActions.addSection`): a new section at the list's end, then
    // its name to type in its heading, scrolled into sight.
    // @feature:sections.manage
    @Test
    fun held_plus_adds_a_section_at_the_end_to_name() {
        page()
        rule.waitForIdle()
        ui.addSection!!.invoke()
        assertEquals(listOf("add null false Add section"), sent)
        // The core made s3 (the sample's last): its heading at the list's end turns into its name's field.
        made.tryEmit("s3")
        rule.waitForIdle()
        rule.onNodeWithTag("section-name-field").assertExists()
        assertTrue("scrolled down to it", state.firstVisibleItemIndex > 0)
        rule.onNodeWithTag("section-name-field").performTextReplacement("Errands")
        rule.onNodeWithTag("section-name-field").performImeAction()
        rule.waitForIdle()
        assertEquals("add null false Add section", sent.first())
        assertEquals("rename s3 Errands", sent.last())
    }

    // Only where a section can go: not the Inbox, an area or a board (its columns have their own +).
    // @feature:sections.manage
    @Test
    fun held_plus_offers_no_section_where_none_can_be_added() {
        page(sampleList.copy(canAddSection = false))
        rule.waitForIdle()
        assertNull(ui.addSection)
    }
}
