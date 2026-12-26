package com.ensydo.nativeapp.screens.smart

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.today.TodayContent
import com.ensydo.nativeapp.screens.today.sampleToday
import com.ensydo.nativeapp.screens.upcoming.UpcomingContent
import com.ensydo.nativeapp.screens.upcoming.sampleUpcomingByList
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** Today's and Upcoming's Completed section: a tap on its heading turns it off, as a list's (SmartView.svelte's DoneSection). */
@Config(qualifiers = "w400dp-h2400dp")
class CompletedHeadComposeTest : NotesComposeTest() {
    // @feature:views.completed-toggle
    @Test
    fun todaysCompletedHeadingTurnsItOff() {
        var off = 0
        rule.setContent {
            EnsydoTheme {
                TodayContent(ScreenState.Ready(sampleToday), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> }, onDoneOff = { off++ })
            }
        }
        rule.onNodeWithTag("section-done").performClick()
        rule.waitForIdle()
        assertEquals(1, off)
    }

    // @feature:views.completed-toggle
    @Test
    fun upcomingsCompletedHeadingTurnsItOff() {
        var off = 0
        rule.setContent {
            EnsydoTheme {
                UpcomingContent(ScreenState.Ready(sampleUpcomingByList), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> }, now = 0L, onDoneOff = { off++ })
            }
        }
        rule.onNodeWithTag("section-done").performClick()
        rule.waitForIdle()
        assertEquals(1, off)
    }
}
