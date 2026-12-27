package com.ensydo.nativeapp.screens.today

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** Today's Overdue heading's Reschedule (tasks.reschedule): its sheet's days, each sent to the core. */
class RescheduleComposeTest : NotesComposeTest() {
    private val picked = mutableListOf<String>()

    private fun show(model: TodayModel = sampleToday.copy(reschedule = 2)) = rule.setContent {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                TodayContent(ScreenState.Ready(model), Chrome(), rememberLazyListState(), {}, { _, _ -> }, onReschedule = { picked += it })
            }
        }
    }

    // @feature:tasks.reschedule
    @Test
    fun overduesRescheduleMovesThemToTheDayPicked() {
        show()
        rule.onNode(hasTestTag("reschedule") and inSight).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Move 2 overdue tasks to:").assertExists()
        rule.onNodeWithTag("reschedule-tomorrow").performClick()
        rule.waitForIdle()
        assertEquals(listOf("tomorrow"), picked)
        rule.onNodeWithTag("reschedule-desc").assertDoesNotExist()
        rule.onNode(hasTestTag("reschedule") and inSight).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("reschedule-week").performClick()
        rule.waitForIdle()
        assertEquals(listOf("tomorrow", "nextWeek"), picked)
    }

    // Nothing the core would move (only notes overdue): no Reschedule.
    // @feature:tasks.reschedule
    @Test
    fun withNothingToMoveThereIsNoReschedule() {
        show(sampleToday.copy(reschedule = 0))
        rule.waitForIdle()
        rule.onNode(hasTestTag("section-overdue") and inSight).assertExists()
        rule.onNodeWithTag("reschedule").assertDoesNotExist()
    }

    // @feature:tasks.reschedule
    @Test
    fun theCountComesFromTheCore() {
        val m = TodayModel.parse(JSONObject("""{"today":"2026-12-16","pinned":[],"overdue":[],"groups":[],"evening":[],"done":[],"routines":[],"reschedule":3}"""))
        assertEquals(3, m.reschedule)
    }
}
