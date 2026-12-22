package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.Inbox
import androidx.compose.ui.test.onNodeWithText
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** A list with no frame from the core yet shows a spinner; a list that is really empty doesn't (SMWFkjgF). */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class ListLoadingComposeTest : NotesComposeTest() {
    private fun show(state: ScreenState<ListModel>) = rule.setContent {
        EnsydoTheme {
            ListContent(
                state,
                emptySet(),
                remember { Chrome() },
                PageHead("Inbox", LucidePaths.Inbox, LocalColors.current.foreground),
                "route-list",
                rememberLazyListState(),
                {}, { _, _ -> }, {}, {}, {}, {}, {},
            )
        }
    }

    // @feature:lists.loading
    @Test
    fun aListWaitingForItsFirstFrameShowsTheSpinner() {
        show(ScreenState.Loading)
        assertEquals(1, count("page-loading"))
    }

    // @feature:lists.loading
    @Test
    fun anEmptyListShowsNoSpinner() {
        show(ScreenState.Ready(empty))
        assertEquals(0, count("page-loading"))
    }

    // @feature:lists.loading
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi")
    fun anEmptyListSpeaksThePhonesLanguage() {
        show(ScreenState.Ready(empty))
        rule.onNodeWithText("Noch keine Aufgaben oder Notizen").assertExists()
        rule.onNodeWithText("Tippe auf +, um eine Aufgabe oder Notiz hinzuzufügen.").assertExists()
    }

    private val empty = ListModel(
        id = "work",
        name = "Work",
        options = ListOptions("none", "manual", "asc", DoneMode.Off, listOf("none"), listOf("manual")),
        parts = emptyList(),
        doneCount = 0,
    )
}
