package com.ensydo.nativeapp.ui.dates

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import androidx.compose.ui.test.junit4.StateRestorationTester
import org.junit.Test
import java.time.YearMonth
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue

/** The When sheet's month (4dqBWOL5): what TalkBack hears of it, and its days and months. */
class MonthPickerTest : NotesComposeTest() {
    private val picked = mutableListOf<String>()

    private fun show(selected: String?, due: String? = null) = rule.setContent {
        EnsydoTheme { Calendar(selected, deadline = false, tag = "cal", today = "2026-12-23", due = due) { picked += it } }
    }

    // @feature:tasks.due-date
    @Test
    fun eachDayIsReadByItsDateAndWhetherItsPicked() {
        show("2026-12-23")
        rule.onNodeWithTag("cal-day-2026-12-23").assertIsSelected().assertContentDescriptionEquals("Wednesday, December 23, 2026")
        rule.onNodeWithTag("cal-day-2026-12-24").assertIsNotSelected()
        // The neighbouring months' days are there and pickable.
        rule.onNodeWithTag("cal-day-2027-01-01").performClick()
        rule.onNodeWithTag("cal-day-2026-12-24").performClick()
        assertEquals(listOf("2027-01-01", "2026-12-24"), picked)
    }

    // @feature:tasks.date-picker-swipe
    @Test
    fun theTitlesActionsAndTheButtonsTurnTheMonth() {
        show("2026-12-23")
        rule.onNodeWithText("December 2026").assertExists()
        // On the month's name, a node TalkBack lands on (the grid isn't one).
        val title = rule.onNodeWithTag("cal-title").fetchSemanticsNode()
        assertTrue(title.config.contains(SemanticsProperties.Heading))
        val actions = title.config[SemanticsActions.CustomActions]
        assertEquals(listOf("Previous month", "Next month"), actions.map { it.label })
        rule.runOnIdle { actions[1].action() }
        rule.onNodeWithText("January 2027").assertExists()
        rule.onNodeWithTag("cal-prev").performClick()
        rule.onNodeWithTag("cal-prev").performClick()
        rule.onNodeWithText("November 2026").assertExists()
        // Back to today's month.
        rule.onNodeWithTag("cal-today").performClick()
        rule.onNodeWithText("December 2026").assertExists()
        // Six weeks a month, in a grid TalkBack knows.
        val info = rule.onNodeWithTag("cal-days").fetchSemanticsNode().config[SemanticsProperties.CollectionInfo]
        assertEquals(6 to 7, info.rowCount to info.columnCount)
        assertEquals(emptyList<String>(), picked)
    }

    // @feature:tasks.due-date
    @Test
    fun aDayPickedElsewhereBringsItsMonth() {
        var selected by androidx.compose.runtime.mutableStateOf<String?>("2026-12-23")
        rule.setContent { EnsydoTheme { Calendar(selected, deadline = false, tag = "cal", today = "2026-12-23") { picked += it } } }
        rule.runOnIdle { selected = "2027-03-02" }
        rule.onNodeWithText("March 2027").assertExists()
        rule.onNodeWithTag("cal-day-2027-03-02").assertIsSelected()
    }

    // @feature:tasks.due-date
    @Test
    fun todayTheStartAndTheDeadlineAreSaid() {
        rule.setContent {
            EnsydoTheme { Calendar("2026-12-28", deadline = true, tag = "cal", today = "2026-12-23", start = "2026-12-24", due = "2026-12-28") { picked += it } }
        }
        fun state(day: String) = rule.onNodeWithTag("cal-day-$day").fetchSemanticsNode().config.getOrElseNullable(SemanticsProperties.StateDescription) { null }
        assertEquals("Today", state("2026-12-23"))
        assertEquals("Start", state("2026-12-24"))
        assertEquals("Deadline", state("2026-12-28"))
        assertEquals(null, state("2026-12-25"))
    }

    /** Turned to another month, then the phone turned: still that month (the pick doesn't take it back). */
    // @feature:tasks.due-date
    @Test
    fun aRotationKeepsTheMonthBrowsed() {
        val restore = StateRestorationTester(rule)
        restore.setContent { EnsydoTheme { Calendar("2026-12-23", deadline = false, tag = "cal", today = "2026-12-23") { picked += it } } }
        rule.onNodeWithTag("cal-next").performClick()
        rule.onNodeWithTag("cal-next").performClick()
        rule.onNodeWithText("February 2027").assertExists()
        restore.emulateSavedInstanceStateRestore()
        rule.onNodeWithText("February 2027").assertExists()
    }

    @Test
    fun sixWeeksFromTheWeeksFirstDay() {
        val monday = monthDays(YearMonth.of(2026, 12), 1)
        assertEquals("2026-11-30", monday.first().toString())
        assertEquals(42, monday.size)
        assertEquals("2026-11-29", monthDays(YearMonth.of(2026, 12), 0).first().toString())
        // A month that starts on the week's first day starts the grid.
        assertEquals("2027-02-01", monthDays(YearMonth.of(2027, 2), 1).first().toString())
    }
}
