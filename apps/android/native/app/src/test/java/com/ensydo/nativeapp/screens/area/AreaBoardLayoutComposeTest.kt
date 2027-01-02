package com.ensydo.nativeapp.screens.area

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.board.flickBy
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.ListColumn
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.WindowColumns
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * How an area's board lays out its columns: a phone pages through them, the next one peeking in
 * beside the one in view (the web's `w-[85vw] snap-center`); a tablet has them side by side at the
 * board's column width. A column cut at the core's cap ends with "Show n more", opening its list.
 */
class AreaBoardLayoutComposeTest : NotesComposeTest() {
    private val opened = mutableListOf<String>()

    private var shown by mutableStateOf(sampleAreaBoard)

    private fun board() = rule.setContent {
        EnsydoTheme {
            Box(Modifier.fillMaxSize()) {
                AreaBoard(shown, remember { Chrome() }, { opened += it }, {}, { _, _ -> }, Modifier.fillMaxSize())
            }
        }
    }

    // @feature:areas.board
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun aPhonePagesThroughTheColumnsTheNextPeekingIn() {
        board()
        await { count("area-column-ops") > 0 }
        val site = rule.onNodeWithTag("area-column-site").getBoundsInRoot()
        val ops = rule.onNodeWithTag("area-column-ops").getBoundsInRoot()
        // Most of the screen's width, not all of it; the next column starts within the screen.
        assertTrue("${site.width}", site.width < 412.dp && site.width > 300.dp)
        assertTrue("${ops.left}", ops.left > site.right && ops.left < 412.dp)
        // Only a peek of it: the screen's edge cuts it.
        assertTrue("${ops.width}", ops.width < site.width / 4)
    }

    // As a list's board (BoardComposeTest): a gentle flick turns one column, a small slow nudge none (XGaGiSrD).
    // @feature:areas.board
    // @feature:board.phone-swipe-columns
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun onAPhoneAGentleFlickTurnsOneColumnASlowNudgeNone() {
        board()
        await { count("area-column-ops") > 0 }
        fun inTheMiddle(id: String) = count("area-column-$id") > 0 &&
            rule.onNodeWithTag("area-column-$id").getBoundsInRoot().let { it.left < 206.dp && it.right > 206.dp }
        fun flick(part: Float, ms: Long) {
            rule.onNodeWithTag("board").performTouchInput { flickBy(part, ms) }
            rule.waitForIdle()
        }
        flick(0.05f, 500)
        assertTrue("a nudge", inTheMiddle("site"))
        flick(0.15f, 200)
        assertTrue("gentle", inTheMiddle("ops"))
        flick(-0.05f, 500)
        assertTrue("a nudge back", inTheMiddle("ops"))
        flick(-0.25f, 300)
        assertTrue("back", inTheMiddle("site"))
    }

    /** A first column that comes after the others is what the area opens on, until it's turned (aANPPMy5). */
    // @feature:areas.board
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun onAPhoneAFirstColumnThatComesLateIsWhatItOpensOn() {
        fun inTheMiddle(id: String) = count("area-column-$id") > 0 &&
            rule.onNodeWithTag("area-column-$id").getBoundsInRoot().let { it.left < 206.dp && it.right > 206.dp }
        val (site, ops) = sampleAreaBoard.columns
        shown = sampleAreaBoard.copy(columns = listOf(ops))
        board()
        await { count("area-column-ops") > 0 }
        shown = sampleAreaBoard.copy(columns = listOf(site, ops))
        rule.waitForIdle()
        assertTrue("opens on the first", inTheMiddle("site"))
        rule.onNodeWithTag("board").performTouchInput { flickBy(0.25f, 200) }
        rule.waitForIdle()
        assertTrue("turned", inTheMiddle("ops"))
        shown = sampleAreaBoard.copy(columns = listOf(site.copy(id = "late", name = "Late"), site, ops))
        rule.waitForIdle()
        assertTrue("stays", inTheMiddle("ops"))
    }

    // @feature:areas.board
    @Test
    @Config(qualifiers = "w1280dp-h900dp-xhdpi")
    fun aTabletHasTheColumnsSideBySideAndACutColumnOpensItsList() {
        board()
        await { count("area-column-ops") > 0 }
        val site = rule.onNodeWithTag("area-column-site").getBoundsInRoot()
        val ops = rule.onNodeWithTag("area-column-ops").getBoundsInRoot()
        assertEquals(site.width, ops.width)
        assertEquals(site.top, ops.top)
        assertTrue(ops.right < 1280.dp)
        // Website holds all its cards; Ops was cut: its last row opens it.
        assertEquals(0, count("area-column-more-site"))
        rule.onNodeWithTag("area-column-more-ops").assertIsDisplayed().performClick()
        rule.waitForIdle()
        assertEquals(listOf("ops"), opened)
    }

    /** A wide window's board takes all of its column, as a list's board does; only lists stand in its middle. */
    // @feature:areas.board
    @Test
    @Config(qualifiers = "w1180dp-h900dp-xhdpi")
    fun onAWideWindowThePageStartsAtItsSide() {
        rule.setContent {
            EnsydoTheme {
                WindowColumns(remember { Chrome() }, Modifier.fillMaxSize()) { columns ->
                    ListColumn(columns) {
                        AreaBoardPage(PageHead("Work", emptyList(), LocalColors.current.foreground), ScreenState.Ready(sampleAreaBoard), remember { Chrome() }, rememberLazyListState(), {}, {}, { _, _ -> })
                    }
                }
            }
        }
        await { count("area-column-site") > 0 }
        assertEquals(0f, rule.onNodeWithTag("board").getBoundsInRoot().left.value, 1f)
    }
}
