package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.area.AreaListContent
import com.ensydo.nativeapp.screens.area.sampleAreaList
import com.ensydo.nativeapp.screens.board.isPhone
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.robolectric.annotation.Config

/** A window's columns (Columns.kt): the list, the open task beside it, and Browse before them, each at a width of its own. */
// @feature:tasks.open-details
class ColumnsScreenshotTest : NotesComposeTest() {
    private lateinit var ui: Chrome
    private var phone = false

    private fun show(open: Boolean = true) {
        rule.setContent {
            EnsydoTheme { CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                val row = sampleAreaList.parts.firstNotNullOf { it.rows.firstOrNull() }.task
                val ui = remember { Chrome().apply { if (open) card = CardRequest(row, CardOrigin.None) } }.also { this.ui = it }
                val scope = rememberCoroutineScope()
                WindowColumns(ui, Modifier.fillMaxSize()) { columns ->
                    ColumnsGround(columns)
                    ListColumn(columns) {
                        // (As the app does it: the pages see their column's width as the screen's.)
                        CompositionLocalProvider(LocalConfiguration provides android.content.res.Configuration(LocalConfiguration.current).apply { screenWidthDp = columns.list.value.toInt() }) { phone = isPhone() }
                        AreaListContent(sampleAreaList, ui, rememberLazyListState())
                        HeaderCard(open = ui.headerMenu == HeaderMenu.More, onDismiss = {}, side = ui.headSide) { Box(Modifier.fillMaxWidth().height(40.dp).testTag("card")) }
                    }
                    if (columns.browse > 0.dp) {
                        val cards = remember { BarCardState(scope) }
                        BrowseColumn(columns) { BrowseCard(BrowseSheetScreenshotTest.SAMPLE, ui, cards, Place.Today, onOpenInbox = {}, onOpenList = {}, column = true) }
                    }
                    ui.card?.let { req ->
                        TaskCardOverlay(
                            req = req, room = columns.cardRoom(LocalDensity.current.density, constraints.maxWidth.toFloat(), beside = true), listName = "Home", inInbox = false, rowRect = { null },
                            onSave = {}, onRename = { _, _ -> }, notesCore = FakeNotesCore(), facts = CardFacts(), onDone = {}, onCheckOff = {}, onUncheck = {},
                        )
                    }
                }
            } }
        }
        rule.waitForIdle()
    }

    private fun shot(name: String, open: Boolean = true) {
        show(open)
        rule.onRoot().captureRoboImage("screenshots/columns-$name.png")
    }

    @Test
    @Config(qualifiers = "w840dp-h900dp-xhdpi")
    fun twoLight() = shot("two-light")

    @Test
    @Config(qualifiers = "w840dp-h900dp-night-xhdpi")
    fun twoDark() = shot("two-dark")

    /** With none open the rows stand in the middle. */
    @Test
    @Config(qualifiers = "w840dp-h900dp-xhdpi")
    fun twoNoneOpen() = shot("two-none", open = false)

    @Test
    @Config(qualifiers = "w1280dp-h800dp-xhdpi")
    fun threeLight() = shot("three-light")

    @Test
    @Config(qualifiers = "w1280dp-h800dp-night-xhdpi")
    fun threeDark() = shot("three-dark")

    /** The header's buttons stand in from the side with the rows: ⋯'s card opens under them. */
    @Test
    @Config(qualifiers = "w840dp-h900dp-xhdpi")
    fun theHeadersCardOpensUnderItsButton() {
        show(open = false)
        rule.runOnIdle { ui.headerMenu = HeaderMenu.More }
        rule.waitForIdle()
        val card = rule.onNodeWithTag("card").fetchSemanticsNode().boundsInRoot
        // 12 from the side, 6 inside the card.
        assertEquals(840f - 82f - 12f - 6f, card.right / rule.density.density, 2f)
    }

    /** A board stays a tablet's as a task opens beside it, however narrow its column gets. */
    // @feature:board.columns
    @Test
    @Config(qualifiers = "w620dp-h900dp-xhdpi")
    fun aBoardIsATabletsBesideTheOpenTask() {
        show()
        assertFalse(phone)
    }
}
