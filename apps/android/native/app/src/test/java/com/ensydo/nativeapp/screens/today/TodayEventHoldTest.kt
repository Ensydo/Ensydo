package com.ensydo.nativeapp.screens.today

import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Today's event sheet: an event's details watched while held, one at a time, let go after. */
// @feature:calendars.events-in-today
@RunWith(RobolectricTestRunner::class)
class TodayEventHoldTest {
    private class Fake : ScreenSource {
        val watching: MutableSet<String> = java.util.concurrent.ConcurrentHashMap.newKeySet()
        val models = mutableMapOf<String, String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watching += key
            onChange()
            return AutoCloseable { watching -= key }
        }

        override fun read(key: String) = models[key]

        override fun send(event: () -> JSONObject) = Unit
    }

    private val event = javaClass.getResource("/calendar-event.json")!!.readText()

    @Test
    fun anEventIsWatchedWhileHeldAndOneAtATime() {
        val fake = Fake()
        val lunch = Route.Calendar.eventKeyOf("home/lunch")
        val other = Route.Calendar.eventKeyOf("home/other")
        fake.models[lunch] = event
        val vm = TodayViewModel(fake)
        // Today's key is watched from the view model's thread (its look decides the key).
        runBlocking { withTimeout(5_000) { while (Route.Today.coreKey !in fake.watching) kotlinx.coroutines.delay(10) } }
        val held = vm.holdEvent("home/lunch")
        val ready = runBlocking { withTimeout(5_000) { held.first { it is ScreenState.Ready } } } as ScreenState.Ready
        assertEquals("home/lunch", ready.model.key)
        assertSame(held, vm.holdEvent("home/lunch"))
        assertEquals(setOf(Route.Today.coreKey, lunch), fake.watching)
        // Another event's sheet: the first is let go.
        vm.holdEvent("home/other")
        assertEquals(setOf(Route.Today.coreKey, other), fake.watching)
        // Letting go of one that isn't held changes nothing.
        vm.releaseEvent("home/lunch")
        assertEquals(setOf(Route.Today.coreKey, other), fake.watching)
        vm.releaseEvent("home/other")
        assertEquals(setOf(Route.Today.coreKey), fake.watching)
    }
}
