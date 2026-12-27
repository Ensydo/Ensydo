package com.ensydo.nativeapp.screens.list

import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlinx.coroutines.runBlocking

/** The page filter on a list's page: ⋮'s Filter tasks opens the field, what's typed goes to the look, Back or emptying it ends it. */
class PageFilterComposeTest : NotesComposeTest() {
    private val ui = Chrome()
    private var query by mutableStateOf("")
    private var back: OnBackPressedDispatcher? = null
    private var shown by mutableStateOf(true)

    private lateinit var list: LazyListState

    private fun show(model: ListModel = sampleList) = rule.setContent {
        EnsydoTheme {
            back = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
            Column {
                // ⋮'s row as HeaderMenuLayer draws it.
                PageFilterMenuRow(ui) {}
                if (shown) {
                    val filter = rememberPageFilter(ui, query, { query = it })
                    ListContent(
                        ScreenState.Ready(model),
                        emptySet(),
                        ui,
                        PageHead("Work", LucidePaths.List, Color.Black),
                        "route-list",
                        rememberLazyListState().also { list = it },
                        {}, { _, _ -> }, {}, {}, {}, {}, {},
                        pageFilter = filter,
                    )
                }
            }
        }
    }

    // @feature:views.page-filter
    @Test
    fun theMenuOpensTheFieldFocusedAndBackEndsIt() {
        show()
        assertEquals(0, count("filter-input"))
        rule.onNodeWithTag("menu-filter").performClick()
        await { count("filter-input") > 0 }
        rule.onNodeWithTag("filter-input").assertIsFocused()
        rule.onNodeWithTag("filter-input").performTextInput("rpt")
        await { query == "rpt" }

        rule.runOnIdle { back!!.onBackPressed() }
        await { count("filter-input") == 0 }
        assertEquals("", query)
    }

    // The header stays with its ⋮ while the page scrolls: the field comes into sight from anywhere.
    // @feature:views.page-filter
    @Test
    fun openedFromFurtherDownThePageGoesUpToTheField() {
        show()
        rule.runOnIdle { runBlocking { list.scrollToItem(6) } }
        rule.waitForIdle()
        assertTrue(list.firstVisibleItemIndex > 0)
        rule.onNodeWithTag("menu-filter").performClick()
        await { count("filter-input") > 0 }
        rule.onNodeWithTag("filter-input").assertIsFocused().assertIsDisplayed()
    }

    // @feature:views.page-filter
    @Test
    fun aLongDescriptionDoesntKeepTheFieldOutOfSight() {
        show(sampleList.copy(description = List(60) { "Line $it" }.joinToString("\n")))
        await { count("notes-row-0") > 0 }
        rule.waitForIdle()
        rule.onNodeWithTag("menu-filter").performClick()
        await { count("filter-input") > 0 }
        rule.waitForIdle()
        rule.onNodeWithTag("filter-input").assertIsFocused().assertIsDisplayed()
    }

    // @feature:views.page-filter
    @Test
    fun emptiedAfterTypingOrClosedItGoesAway() {
        show()
        rule.onNodeWithTag("menu-filter").performClick()
        rule.onNodeWithTag("filter-input").performTextInput("v")
        await { query == "v" }
        rule.onNodeWithTag("filter-input").performTextClearance()
        await { count("filter-input") == 0 }
        assertEquals("", query)

        rule.onNodeWithTag("menu-filter").performClick()
        rule.onNodeWithTag("filter-input").performTextInput("ven")
        await { query == "ven" }
        rule.onNodeWithTag("filter-close").performClick()
        await { count("filter-input") == 0 }
        assertEquals("", query)
    }

    // @feature:views.page-filter
    @Test
    fun onlyAPageOnScreenOffersIt() {
        show()
        assertEquals(1, count("menu-filter"))
        rule.runOnIdle { shown = false }
        await { count("menu-filter") == 0 }
        assertNull(ui.pageFilter)
    }
}
