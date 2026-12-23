package com.ensydo.nativeapp.screens.calendar

import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArrayList

/** The calendar with its view model: the view kept between opens, a month's day opened as Day and Back to the month. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CalendarScreenTest : NotesComposeTest() {
    private fun resource(name: String) = javaClass.getResource("/$name")!!.readText()

    /** The core: the sample month, days and layers (the layers once [layersRead]). */
    private inner class Fake : ScreenSource {
        val sent = CopyOnWriteArrayList<JSONObject>()
        val keys = CopyOnWriteArrayList<String>()
        private val changes = CopyOnWriteArrayList<() -> Unit>()

        @Volatile
        var layersRead = true

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            keys += key
            changes += onChange
            onChange()
            return AutoCloseable { changes.remove(onChange) }
        }

        override fun read(key: String): String? = when (JSONObject(key).getString("screen")) {
            "calendar" -> resource("calendar-month.json")
            "calendarDays" -> resource("calendar-days.json")
            "calendarLayers" -> if (layersRead) resource("calendar-layers.json") else null
            else -> null
        }

        override fun send(event: () -> JSONObject) {
            sent += event()
        }

        fun changed() = changes.forEach { it() }

        /** How many days the last run of days shown has (Day 1, Week 7); null without one. */
        fun lastCount() = keys.lastOrNull { JSONObject(it).getString("screen") == "calendarDays" }?.let { JSONObject(it).getInt("count") }
    }

    /** Keeps the view in memory, as the app's store does between opens. */
    private class Store(var kept: CalendarRange?) : CalendarRangeStore {
        override fun range() = kept

        override fun known() = kept

        override fun save(range: CalendarRange) {
            kept = range
        }
    }

    private val core = Fake()
    private lateinit var back: OnBackPressedDispatcher

    /** The calendar opened (again): a new view model, as each visit to the calendar has. */
    private var vm by mutableStateOf<CalendarViewModel?>(null)

    private fun show(store: CalendarRangeStore) {
        val first = vm == null
        rule.runOnUiThread { vm = CalendarViewModel(core, store) }
        if (!first) return
        rule.setContent {
            back = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            EnsydoTheme { vm?.let { key(it) { CalendarScreen(it) } } }
        }
    }

    private fun shown(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().any { it.boundsInRoot.width > 0f }

    // @feature:calendar.views
    @Test
    fun theChosenViewIsKeptAndDrawnAtOnce() {
        val store = Store(null)
        show(store)
        await { shown("calendar-month-day") }
        rule.onNodeWithTag("calendar-view").performClick()
        rule.onNodeWithTag("calendar-view-week").performClick()
        await { core.lastCount() == 7 }
        assertEquals(CalendarRange.Week, store.kept)
        // Opened again: Week from the first frame (known without reading storage), no month first.
        core.keys.clear()
        show(store)
        assertEquals(CalendarRange.Week, vm!!.range.value)
        // Its days come from the core's thread: wait for them, not for idle.
        await { shown("calendar-days") }
        assertEquals(7, core.lastCount())
        assertTrue(core.keys.none { JSONObject(it).getString("screen") == "calendar" })
    }

    // @feature:calendar.views
    @Test
    fun aDayTappedInTheMonthShowsDayAndBackGoesToTheMonth() {
        show(Store(CalendarRange.Month))
        await { shown("calendar-month-day") }
        // Found and tapped in one go: a neighbouring month composed in between moves the days' indices.
        val inSight = SemanticsMatcher("in sight") { it.boundsInRoot.width > 0f }
        rule.onAllNodes(hasTestTag("calendar-month-day") and inSight)[14].performTouchInput { click(center) }
        await { core.lastCount() == 1 && shown("calendar-days") }
        assertTrue(!shown("calendar-month-day"))
        rule.runOnUiThread { back.onBackPressed() }
        await { shown("calendar-month-day") }
        assertTrue(!shown("calendar-days"))
    }

    // @feature:calendar.layers
    @Test
    fun showCompletedWorksBeforeTheLayersAreRead() {
        core.layersRead = false
        show(Store(CalendarRange.Month))
        await { shown("calendar-month-day") }
        rule.onNodeWithTag("calendar-view").performClick()
        // Not read yet: drawn loading, neither on nor off.
        assertTrue(shown("calendar-show-completed-loading"))
        rule.onNodeWithTag("calendar-show-completed").performClick()
        // Show declined tapped too before they're read: both go out.
        rule.onNodeWithTag("calendar-view").performClick()
        rule.onNodeWithTag("calendar-show-declined").performClick()
        rule.waitForIdle()
        assertTrue(core.sent.none { it.optString("event") == "layers" })
        // Read now: each tap goes out as the layers say (the sample shows done tasks: hide them;
        // it hides declined events: show them).
        core.layersRead = true
        core.changed()
        await { core.sent.count { it.optString("event") == "layers" } == 2 }
        val changes = core.sent.filter { it.optString("event") == "layers" }.map { it.getJSONObject("changes") }
        val hidden = changes.flatMap { c -> (0 until c.getJSONArray("hide").length()).map { c.getJSONArray("hide").getString(it) } }
        val showing = changes.flatMap { c -> (0 until c.getJSONArray("show").length()).map { c.getJSONArray("show").getString(it) } }
        assertEquals(listOf("completed"), hidden)
        assertEquals(listOf("declined"), showing)
    }
}
