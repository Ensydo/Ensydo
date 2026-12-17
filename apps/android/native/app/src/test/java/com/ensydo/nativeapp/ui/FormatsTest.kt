package com.ensydo.nativeapp.ui

import androidx.compose.runtime.CompositionLocalProvider
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.calendar.clock
import com.ensydo.nativeapp.screens.calendar.hourLabel
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.SettingsModel
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * The time format Settings › General picks (synced `timeFormat`) in the rows' words and the time
 * picker, over the phone's clock; the date format leaves the rows' dates alone, as on the web.
 */
class FormatsTest : NotesComposeTest() {
    // @feature:settings.formats
    @Test
    fun theClockIsThePickedOneElseThePhones() {
        assertEquals(listOf(true, false, true, false), listOf(clock24("24", false), clock24("12", true), clock24("auto", true), clock24("auto", false)))
    }

    // @feature:settings.formats
    @Test
    fun rowDatesStayInTheLocalesWordsWhateverTheDateFormat() {
        // As the web's dayLabel: the date format is for dates in numbers, not "26 Dec".
        val shown = mutableListOf<String>()
        val order = androidx.compose.runtime.mutableStateOf("auto")
        rule.setContent {
            CompositionLocalProvider(LocalSynced provides SettingsModel(dateFormat = order.value)) {
                ProvideRowWords { shown += currentRowWords().day(DateFact("2026-12-26", null, 9, "date")) }
            }
        }
        rule.waitForIdle()
        order.value = "mdy"
        rule.waitForIdle()
        assertEquals(listOf("Dec 26"), shown.distinct())
    }

    // @feature:settings.formats
    @Test
    @Config(qualifiers = "en-rUS")
    fun theRowsAndTheTimePickerFollowThePickedClock() {
        val shown = mutableMapOf<String, Pair<String, String>>()
        val picked = androidx.compose.runtime.mutableStateOf("24")
        rule.setContent {
            CompositionLocalProvider(LocalSynced provides SettingsModel(timeFormat = picked.value)) {
                ProvideRowWords {
                    shown[picked.value] = currentRowWords().time("19:05") to timeLabel("19:05")
                }
            }
        }
        rule.waitForIdle()
        picked.value = "12"
        rule.waitForIdle()
        assertEquals("19:05" to "19:05", shown["24"])
        assertEquals("7:05 PM", shown["12"]?.first)
        // The locale's words for the 12-hour clock (its space may be a narrow one).
        assertEquals("7:05PM", shown["12"]?.second?.replace(Regex("\\s"), ""))
    }

    // The calendar's hours and its agenda's times follow it too, as the web's calendar view (hour12()).
    // @feature:settings.formats @feature:calendar.views
    @Test
    @Config(qualifiers = "en-rUS")
    fun theCalendarFollowsThePickedClock() {
        val shown = mutableMapOf<String, Pair<String, String>>()
        val picked = androidx.compose.runtime.mutableStateOf("24")
        rule.setContent {
            CompositionLocalProvider(LocalSynced provides SettingsModel(timeFormat = picked.value)) {
                shown[picked.value] = hourLabel(19) to clock(19 * 60 + 5)
            }
        }
        rule.waitForIdle()
        picked.value = "12"
        rule.waitForIdle()
        val plain = { t: String? -> t?.replace(Regex("\\s"), "") }
        assertEquals("19" to "19:05", shown["24"])
        assertEquals(listOf("7PM", "7:05PM"), listOf(plain(shown["12"]?.first), plain(shown["12"]?.second)))
    }
}
