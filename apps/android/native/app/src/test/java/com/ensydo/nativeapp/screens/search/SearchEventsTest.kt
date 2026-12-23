package com.ensydo.nativeapp.screens.search

import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.FloatSearchContent
import com.ensydo.nativeapp.ui.SearchPick
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** Search finds calendar events (the core's `search_events.rs`): read, drawn after the tasks with when they are, a tap opens one. */
class SearchEventsTest : NotesComposeTest() {
    private val json = """{"screen":"search","query":"lunch","tasks":[],"hiddenTasks":0,"lists":[],"tags":[],"hiddenTags":0,"recent":false,
        "events":[
          {"key":"home/a","title":"Lunch","color":"green","date":"2026-12-16","days":1,"thisYear":true,"start":750},
          {"key":"home/b","title":"","color":"blue","date":"2026-12-18","days":3,"thisYear":true,"start":null}
        ]}"""

    // @feature:search.events
    @Test
    fun readsTheEventsFound() {
        val m = SearchModel.parse(JSONObject(json))
        assertFalse(m.none)
        assertEquals(
            listOf(
                EventHit("home/a", "Lunch", "green", "2026-12-16", 1, true, 750),
                EventHit("home/b", "", "blue", "2026-12-18", 3, true, null),
            ),
            m.events,
        )
        // An older core's model has none.
        assertEquals(emptyList<EventHit>(), SearchModel.parse(JSONObject(json.replace(Regex(",\\s*\"events\":\\[[^]]*]"), ""))).events)
    }

    // @feature:search.events
    @Test
    fun theyShowUnderEventsAndATapOpensOne() {
        val opened = mutableListOf<String>()
        rule.setContent {
            EnsydoTheme {
                FloatSearchContent(
                    "lunch",
                    SearchModel.parse(JSONObject(json)),
                    emptyList(),
                    SearchPick({}, {}, onOpenEvent = { opened += it }),
                    onType = {},
                    onPick = { "" },
                    onUnpick = {},
                    onRemember = {},
                    onClose = {},
                    animate = false,
                )
            }
        }
        rule.onNodeWithText("Events").assertExists()
        assertEquals(2, rule.onAllNodesWithTag("search-event").fetchSemanticsNodes().size)
        // Tomorrow, at its start as this phone writes times (12:30, or 12:30 PM).
        rule.onNodeWithText("Tomorrow 12:30", substring = true).assertExists()
        rule.onNodeWithText("Untitled").assertExists()
        rule.onNodeWithText("Lunch").performClick()
        rule.waitForIdle()
        assertEquals(listOf("home/a"), opened)
    }
}
