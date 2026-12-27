package com.ensydo.nativeapp.screens.today

import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.list.MemFolds
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** Today's Schedule folds under its heading, as the web's `schedule:today`, and the device keeps it. */
class TodayScheduleFoldComposeTest : NotesComposeTest() {
    /** The core: Today with a calendar's events (today-events.json, the core's). */
    private class Fake : ScreenSource {
        private val today = javaClass.getResource("/today-events.json")!!.readText()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? = if (key == Route.Today.coreKey) today else null

        override fun send(event: () -> JSONObject) = Unit
    }

    // @feature:calendars.events-in-today
    @Test
    fun theSchedulesHeadingFoldsItsEventsAndTheDeviceKeepsIt() {
        val store = MemFolds()
        val vm = TodayViewModel(Fake(), store)
        rule.setContent { EnsydoTheme { TodayScreen(vm, Chrome(), {}, { _, _ -> }) } }
        await { count("event-home/d") == 1 }
        rule.onNode(hasTestTag("section-schedule") and inSight).performClick()
        await { count("event-home/d") == 0 }
        rule.onNode(hasTestTag("section-schedule") and inSight).assertExists()
        await { TodayViewModel.SCHEDULE_FOLD in store.keys }
        // Another time: it opens folded; the routines' fold is its own.
        val again = TodayViewModel(Fake(), store)
        await { again.scheduleFold.folded.value }
        assertEquals(false, again.routinesFolded.value)
        rule.runOnIdle { vm.scheduleFold.toggle() }
        await { count("event-home/d") == 1 }
        await { TodayViewModel.SCHEDULE_FOLD !in store.keys }
    }

    /** Folded, the Schedule is its heading alone: what's under it starts right after (schedule:today). */
    // @feature:calendars.events-in-today
    @Test
    fun aFoldedScheduleIsItsHeadingAlone() {
        val events = TodayModel.parse(org.json.JSONObject(javaClass.getResource("/today-events.json")!!.readText())).events
        val withEvents = sampleTodayWithRoutines.copy(events = events)
        val open = todayLayout(withEvents, routinesFolded = true, now = 0L)
        val folded = todayLayout(withEvents, routinesFolded = true, now = 0L, scheduleFolded = true)
        assertEquals(open.heads["schedule"], folded.heads["schedule"])
        assertEquals(folded.heads.getValue("schedule") + 1, folded.heads["routines"])
        // Open, the events (and the now line) come between.
        assertEquals(open.heads.getValue("schedule") + 1 + events.chips.size + events.rows.size + 1, open.heads["routines"])
    }
}
