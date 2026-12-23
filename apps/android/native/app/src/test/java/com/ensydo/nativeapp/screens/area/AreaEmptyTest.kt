package com.ensydo.nativeapp.screens.area

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.SheetKind
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** An area with no lists and nothing of its own says so, and offers New list here (the web's EmptyList for an area). */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class AreaEmptyTest : NotesComposeTest() {
    private val ui = Chrome()

    private fun show(model: com.ensydo.nativeapp.screens.list.ListModel) = rule.setContent {
        EnsydoTheme { AreaListContent(model, ui, rememberLazyListState()) }
    }

    // @feature:areas.page
    @Test
    fun anEmptyAreaOffersANewListThere() {
        show(sampleAreaList.copy(parts = emptyList(), routines = emptyList()))
        await { count("empty-area") > 0 }
        assertEquals(0, count("empty-list"))
        rule.onNodeWithTag("empty-area-new-list").performClick()
        rule.waitForIdle()
        assertEquals(SheetKind.NewList, ui.sheet)
    }

    // @feature:areas.page
    @Test
    fun anAreaWithAListIsNotEmpty() {
        show(sampleAreaList.copy(parts = sampleAreaList.parts.filter { it.head is PartHead.Sublist && it.rows.isEmpty() }, routines = emptyList()))
        await { count("area-list-repairs") > 0 }
        assertEquals(0, count("empty-area"))
    }
}
