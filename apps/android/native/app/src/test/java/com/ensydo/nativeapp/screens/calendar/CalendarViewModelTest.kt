package com.ensydo.nativeapp.screens.calendar

import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.Shadows.shadowOf
import java.time.Duration
import java.util.concurrent.CopyOnWriteArrayList

/** The calendar's view model: the zoom kept and shared, and the clock's ticks only while the app is shown. */
class CalendarViewModelTest : NotesComposeTest() {
    /** The core: the sample's 3 days, whose day end and Plan half hour are long past. */
    private class Fake : ScreenSource {
        val sent = CopyOnWriteArrayList<JSONObject>()
        private val days = javaClass.getResource("/calendar-days.json")!!.readText()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? = if (JSONObject(key).getString("screen") == "calendarDays") days else null

        override fun send(event: () -> JSONObject) {
            sent += event()
        }

        fun ticks() = sent.count { it.optString("event") == "tick" }
    }

    private fun idleFor(seconds: Long) = shadowOf(android.os.Looper.getMainLooper()).idleFor(Duration.ofSeconds(seconds))

    // @feature:calendar.plan-mode
    @Test
    fun noTickWhileTheAppIsAway() {
        val core = Fake()
        lateinit var vm: CalendarViewModel
        rule.runOnUiThread { vm = CalendarViewModel(core) }
        rule.runOnUiThread { vm.shown(false) }
        lateinit var days: kotlinx.coroutines.flow.StateFlow<*>
        rule.runOnUiThread { days = vm.holdDays(null, 3) }
        await { days.value is com.ensydo.nativeapp.screens.ScreenState.Ready<*> }
        idleFor(5)
        assertEquals(0, core.ticks())
        // Back on screen: the tick that came due meanwhile, once.
        rule.runOnUiThread { vm.shown(true) }
        idleFor(5)
        await { core.ticks() == 1 }
    }

    // @feature:calendar.layers
    @Test
    fun theCoresClockMovesOnWhileTheLayersAreOpen() {
        val core = Fake()
        lateinit var vm: CalendarViewModel
        rule.runOnUiThread { vm = CalendarViewModel(core) }
        rule.runOnUiThread { vm.holdLayers() }
        assertEquals("set as they open", 1, core.ticks())
        idleFor(35)
        assertEquals(2, core.ticks())
        rule.runOnUiThread { vm.shown(false) }
        idleFor(65)
        assertEquals("not while the app is away", 2, core.ticks())
        rule.runOnUiThread {
            vm.shown(true)
            vm.releaseLayers()
        }
        idleFor(65)
        assertEquals("nor once they're closed", 2, core.ticks())
    }

    // @feature:calendar.pinch-zoom
    @Test
    fun theZoomIsKeptAndEveryCalendarShowsIt() {
        val store = CalendarRangeStore.prefs(ApplicationProvider.getApplicationContext())
        lateinit var one: CalendarViewModel
        lateinit var two: CalendarViewModel
        rule.runOnUiThread {
            one = CalendarViewModel(Fake(), store)
            two = CalendarViewModel(Fake(), store)
        }
        rule.runOnUiThread { one.keepZoom(77f) }
        // The other calendar screen follows at once.
        await { two.zoom.value == 77f }
        // Kept: read back from storage.
        await { store.zoom() == 77f }
        assertTrue(store.zooms?.value == 77f)
    }

    // @feature:calendar.views
    @Test
    fun thePutAwaySwitchIsKeptForTheNextTime() {
        val store = CalendarRangeStore.prefs(ApplicationProvider.getApplicationContext())
        lateinit var one: CalendarViewModel
        rule.runOnUiThread { one = CalendarViewModel(Fake(), store) }
        await { one.range.value != null }
        assertEquals(false, one.viewsHidden)
        rule.runOnUiThread { one.keepViewsHidden(true) }
        await { store.viewsHidden() }
        lateinit var two: CalendarViewModel
        rule.runOnUiThread { two = CalendarViewModel(Fake(), store) }
        await { two.viewsHidden }
        store.saveViewsHidden(false)
    }

    // @feature:calendar.views
    @Test
    fun aNewStartReadsThePutAwaySwitchBeforeTheView() {
        // What's kept is known only once it's read, as after the app started.
        val store = object : CalendarRangeStore {
            override fun range() = CalendarRange.Month
            override fun save(range: CalendarRange) = Unit
            override fun viewsHidden(read: Boolean) = read
        }
        lateinit var vm: CalendarViewModel
        rule.runOnUiThread { vm = CalendarViewModel(Fake(), store) }
        await { vm.range.value != null }
        assertEquals(true, vm.viewsHidden)
    }
}
