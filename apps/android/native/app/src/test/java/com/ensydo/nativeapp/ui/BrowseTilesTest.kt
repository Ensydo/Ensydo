package com.ensydo.nativeapp.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseTiles
import com.ensydo.nativeapp.core.NextEvent
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.nav.shown
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** Browse's Routines and Calendar as tiles in the new navigation (j8hF0ROI), as rows without it. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class BrowseTilesTest : NotesComposeTest() {
    private val opened = mutableListOf<String>()
    private var tiles by mutableStateOf<BrowseTiles?>(null)

    private fun show(shape: BarShape = BarShape.Five) = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalBarShape provides shape) {
                val scope = rememberCoroutineScope()
                val cards = remember { BarCardState(scope).apply { browseH = 2400f } }
                BrowseCard(
                    UiState(), remember { Chrome() }, cards, Place.Today, onOpenInbox = {}, onOpenList = {},
                    onOpenCalendar = { opened += "calendar" }, onOpenPlace = { opened += it.name }, tiles = tiles,
                )
            }
        }
    }

    // @feature:habits.page @feature:calendar.views
    @Test
    fun theTilesOpenTheirPagesAndSayWhatsInThem() {
        tiles = BrowseTiles(routines = 4, due = 3, done = 1, calendars = true, next = NextEvent("Lunch", 12 * 60))
        show()
        rule.onNodeWithText("1 of 3 done today", substring = true).assertIsDisplayed()
        rule.onNodeWithText("Next: Lunch, ", substring = true).assertIsDisplayed()
        rule.onNodeWithTag("browse-routines").performClick()
        rule.onNodeWithTag("browse-calendar").performClick()
        assertEquals(listOf("Routines", "calendar"), opened)

        for ((t, line) in listOf(
            BrowseTiles(0, 0, 0) to "Start your first",
            BrowseTiles(2, 0, 0) to "Nothing due today",
            BrowseTiles(2, 2, 2) to "All done today",
            BrowseTiles(2, 0, 0, calendars = true) to "Nothing more today",
        )) {
            tiles = t
            rule.onNodeWithText(line, substring = true).assertIsDisplayed()
        }
    }

    @Test
    fun withoutTheNewNavigationTheyAreRowsWithoutALine() {
        tiles = BrowseTiles(0, 0, 0)
        show(BarShape.Own)
        rule.onNodeWithTag("browse-routines").assertIsDisplayed()
        rule.onNodeWithText("Start your first", substring = true).assertDoesNotExist()
    }

    @Test
    fun theCoresTilesAreRead() {
        val full = """{"screen":"tiles","routines":2,"due":2,"done":1,"calendars":true,"next":{"title":"Lunch","start":720,"startMs":5},"nextChangeAt":5}"""
        assertEquals(BrowseTiles(2, 2, 1, true, NextEvent("Lunch", 720), 5L), BrowseTiles.parse(JSONObject(full)))
        val none = """{"screen":"tiles","routines":0,"due":0,"done":0,"calendars":false,"next":null,"nextChangeAt":null}"""
        assertNull(BrowseTiles.parse(JSONObject(none)).next)
    }

    /** Routines lights its place also when opened from Today, the calendar Upcoming's. */
    // @feature:views.phone-bar
    @Test
    fun theirPagesLightThePlaceTheyBelongTo() {
        assertEquals("habits", shownPlace(listOf(Route.Today, Route.Routines).shown(), inboxId = null))
        assertEquals("upcoming", BarTrial.placeOf(Route.Calendar))
        assertNull(BarTrial.placeOf(Route.Today))
        assertTrue(BarTrial.PLACES.all { shownPlace(barRoute(it)!!, inboxId = null) == it.value })
    }
}
