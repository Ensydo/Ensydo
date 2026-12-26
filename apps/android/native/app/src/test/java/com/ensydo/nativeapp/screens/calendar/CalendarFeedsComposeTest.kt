package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** What the calendar shows says under the calendars when they were updated and which couldn't be. */
// @feature:calendar.layers
class CalendarFeedsComposeTest : NotesComposeTest() {
    private val layers = CalendarLayersModel.parse(JSONObject(javaClass.getResource("/calendar-layers.json")!!.readText()))
    private var feeds by mutableStateOf<CalendarFeeds?>(null)

    @Test
    fun theyAreSaidUnderTheCalendars() {
        rule.setContent { EnsydoTheme { Column(Modifier.verticalScroll(rememberScrollState())) { CalendarLayers(layers.copy(feeds = feeds), {}) } } }
        assertEquals("nothing to say", 0, count("calendar-updated"))

        feeds = CalendarFeeds(refreshing = true, updatedAgo = null, failed = emptyList())
        rule.onNodeWithTag("calendar-updated").assertTextEquals("Updating…")
        assertEquals(0, count("calendar-update-failed"))

        feeds = CalendarFeeds(refreshing = false, updatedAgo = Ago(2, Ago.Unit.Hour), failed = listOf("Holidays", "Work"))
        rule.onNodeWithTag("calendar-updated").assertTextEquals("Updated 2 hours ago")
        rule.onNodeWithTag("calendar-update-failed").assertTextEquals("Couldn’t update Holidays, Work")
    }
}
