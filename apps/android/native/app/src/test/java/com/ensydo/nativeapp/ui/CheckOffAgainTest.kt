package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.TaskRow as Task
import com.ensydo.nativeapp.ui.TaskRow as TaskRowView
import org.junit.Assert.assertEquals
import org.junit.Test

/** The box of a row after it's ticked off (1SXsBHPp). */
class CheckOffAgainTest : NotesComposeTest() {
    private var task by mutableStateOf(Task("t1", "Water the plants", done = false, listId = "inbox", start = DateFact("2026-12-16", null, 0), repeats = true))
    private val checks = mutableListOf<Boolean>()

    private fun show() = rule.setContent {
        EnsydoTheme { TaskRowView(task = task, ui = Chrome(), onOpen = {}, onCheck = { _, on -> checks += on }) }
    }

    private fun box() = rule.onNodeWithTag("check-t1")

    private fun tick(times: Int) {
        rule.mainClock.autoAdvance = false
        box().performClick()
        await {
            rule.mainClock.advanceTimeByFrame()
            checks.size == times
        }
        box().assertIsOn()
    }

    /** A repeating task moves on to its next date and is never done: its box is empty there, and works. */
    // @feature:tasks.complete
    @Test
    fun aRepeatingTaskCanBeTickedOffAgainOnItsNextDate() {
        show()
        tick(1)
        rule.runOnUiThread { task = task.copy(start = DateFact("2026-12-17", null, 1)) }
        rule.mainClock.advanceTimeBy(100)
        box().assertIsOff()
        tick(2)
        assertEquals(listOf(true, true), checks)
    }

    // @feature:tasks.complete
    @Test
    fun aTaskWhoseCheckOffCameToNothingIsOpenAgain() {
        show()
        tick(1)
        rule.mainClock.advanceTimeBy(5_000)
        box().assertIsOn()
        rule.mainClock.advanceTimeBy(6_000)
        box().assertIsOff()
    }

    // @feature:tasks.complete
    @Test
    fun undoneItIsOpenAgain() {
        show()
        tick(1)
        val open = task
        rule.runOnUiThread { task = open.copy(done = true) }
        rule.mainClock.advanceTimeBy(100)
        box().assertIsOn()
        rule.runOnUiThread { task = open }
        repeat(10) {
            rule.mainClock.advanceTimeByFrame()
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        }
        box().assertIsOff()
    }
}
