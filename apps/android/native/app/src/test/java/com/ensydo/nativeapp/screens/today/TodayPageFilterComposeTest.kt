package com.ensydo.nativeapp.screens.today

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListFilter
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.PageFilterMenuRow
import com.ensydo.nativeapp.screens.list.rememberPageFilter
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Test

/** The page filter on Today: ⋮'s Filter tasks opens the field under the title, what's typed goes to the look's query. */
class TodayPageFilterComposeTest : NotesComposeTest() {
    private val ui = Chrome()
    private val look = MutableStateFlow<ListLook?>(ListLook())

    private fun show() = rule.setContent {
        EnsydoTheme {
            Column {
                // ⋮'s row as HeaderMenuLayer draws it.
                PageFilterMenuRow(ui) {}
                // As TodayScreen does with its view model's look and setQuery.
                val filter = rememberPageFilter(ui, look, { q -> look.value = look.value?.copy(filter = ListFilter(query = q).takeIf { !it.isEmpty }) })
                TodayContent(ScreenState.Ready(sampleToday), ui, rememberLazyListState(), {}, { _, _ -> }, pageFilter = filter)
            }
        }
    }

    // @feature:views.page-filter
    @Test
    fun theMenuOpensTheFieldOnTodayAndWhatsTypedGoesToItsLook() {
        show()
        assertEquals(0, count("filter-input"))
        rule.onNodeWithTag("menu-filter").performClick()
        await { count("filter-input") > 0 }
        rule.onNodeWithTag("filter-input").assertIsFocused()
        rule.onNodeWithTag("filter-input").performTextInput("dent")
        await { look.value?.filter?.query == "dent" }

        rule.onNodeWithTag("filter-close").performClick()
        await { count("filter-input") == 0 }
        assertEquals(ListLook(), look.value)
    }
}
