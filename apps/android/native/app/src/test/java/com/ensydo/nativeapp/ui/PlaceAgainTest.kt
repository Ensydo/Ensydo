package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The bar's place tapped on its own page (7TLYPFDU). */
class PlaceAgainTest : NotesComposeTest() {
    private val ui = Chrome()
    private val list = LazyListState()

    @androidx.compose.runtime.Composable
    private fun APage() = Page(PageHead("Garden", emptyList(), LocalColors.current.foreground), ui, list, Modifier.fillMaxSize()) {
        items(80) { Txt("Row $it", Type.row, LocalColors.current.foreground, Modifier.height(44.dp)) }
    }

    private fun tap() {
        rule.runOnUiThread { ui.placeAgain!!.tap() }
        rule.waitForIdle()
    }

    // @feature:views.phone-bar
    @Test
    fun aPageGoesBackToItsTop() {
        rule.setContent { EnsydoTheme { APage() } }
        rule.runOnIdle { runBlocking { list.scrollToItem(60) } }
        tap()
        assertEquals(0 to 0, list.firstVisibleItemIndex to list.firstVisibleItemScrollOffset)
        // At the top already: nothing.
        tap()
        assertEquals(0, list.firstVisibleItemIndex)
    }

    // @feature:views.phone-bar
    @Test
    fun aBoardsColumnInViewGoesToItsTopToo() {
        val column = LazyListState()
        rule.setContent {
            EnsydoTheme {
                APage()
                androidx.compose.foundation.lazy.LazyColumn(Modifier.height(200.dp), column) { items(50) { Txt("Card $it", Type.row, LocalColors.current.foreground, Modifier.height(44.dp)) } }
            }
        }
        ui.boardList = { column }
        rule.runOnIdle { runBlocking { column.scrollToItem(30) } }
        tap()
        assertEquals(0, column.firstVisibleItemIndex)
    }

    /** What the Routines page hooks in with: its views come once it's at its top. */
    // @feature:views.phone-bar
    @Test
    fun aPlaceWithMoreToShowGoesOnFromItsTop() {
        var next = 0
        val here = androidx.compose.runtime.mutableStateOf(true)
        rule.setContent {
            EnsydoTheme {
                if (here.value) {
                    val again = rememberPlaceAgain(ui) { next++ }
                    CompositionLocalProvider(LocalTapAgain provides again) {
                        BackToTop(again, list)
                        APage()
                    }
                }
            }
        }
        rule.runOnIdle { runBlocking { list.scrollToItem(60) } }
        tap()
        assertEquals(0 to 0, next to list.firstVisibleItemIndex)
        tap()
        assertEquals(1, next)
        here.value = false
        rule.waitForIdle()
        assertNull(ui.placeAgain)
    }
}
