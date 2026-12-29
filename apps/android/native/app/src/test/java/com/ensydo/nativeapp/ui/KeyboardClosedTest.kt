package com.ensydo.nativeapp.ui

import androidx.compose.ui.unit.IntSize
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The person closing the keyboard, told from everything else that takes it away ([KeyboardWatch]). */
@OptIn(ExperimentalCoroutinesApi::class)
class KeyboardClosedTest {
    private val upright = KeyboardAround(IntSize(1080, 2400), focused = true, resumed = true, hardware = false, board = "a")
    private val side = upright.copy(window = IntSize(2400, 1080))

    /** The keyboard app Android has now: it knows before [KeyboardAround] does. */
    private var board = "a"
    private var closed = 0
    private var counts = true
    private val watch = KeyboardWatch({ board }) { closed++ }
    private var last: Job? = null

    /** What the window says next, [ms] before anything else: it cancels what came before, as collectLatest does. */
    private fun TestScope.see(shown: Boolean, around: KeyboardAround = upright, ms: Long = 2_000) {
        last?.cancel()
        last = launch { watch.see(shown, around) { counts } }
        runCurrent()
        advanceTimeBy(ms)
        runCurrent()
    }

    @Test
    fun closedByThePersonItSaysSoOnce() = runTest {
        see(false)
        assertEquals("not up yet", 0, closed)
        see(true, ms = 300)
        see(false)
        assertEquals(1, closed)
        see(true)
        see(false)
        assertEquals(2, closed)
    }

    @Test
    fun aTurnTakesItAwayAndBringsItBack() = runTest {
        see(true)
        // The keyboard may go before the window has turned, or after, or stay away.
        see(false, ms = 60)
        see(false, side)
        see(true, side)
        see(true, upright, ms = 200)
        see(false, upright)
        assertEquals(0, closed)
        // At rest again, closing it counts.
        see(true, upright)
        see(false, upright)
        assertEquals(1, closed)
    }

    @Test
    fun leavingTheAppAndComingBackDoesNot() = runTest {
        see(true)
        see(false, ms = 60)
        see(false, upright.copy(focused = false))
        see(false, upright.copy(focused = false, resumed = false))
        see(false)
        see(true)
        // Left first, the keyboard after.
        see(true, upright.copy(resumed = false), ms = 10)
        see(false, upright.copy(resumed = false))
        // Back with the keyboard still said to be there, gone a moment later.
        see(true, ms = 300)
        see(false)
        assertEquals(0, closed)
    }

    @Test
    fun aDialogOrASheetDoesNot() = runTest {
        val under = upright.copy(focused = false)
        see(true)
        see(true, under, ms = 50)
        see(false, under)
        see(false)
        see(true)
        see(false, ms = 60)
        see(false, under)
        assertEquals(0, closed)
    }

    @Test
    fun anotherKeyboardDoesNot() = runTest {
        see(true)
        board = "b"
        see(false, ms = 300)
        see(false, upright.copy(board = "b"), ms = 300)
        see(true, upright.copy(board = "b"))
        assertEquals(0, closed)
        see(false, upright.copy(board = "b"))
        assertEquals(1, closed)
    }

    @Test
    fun aKeyboardThatFloatsIsStillThere() {
        assertTrue(keyboardShown(target = 900, visible = true) { true })
        assertTrue(keyboardShown(target = 0, visible = true) { true })
        // On its way out: its room is given back, Compose hears last.
        assertFalse(keyboardShown(target = 0, visible = true) { false })
        assertFalse(keyboardShown(target = 0, visible = false) { true })
    }

    @Test
    fun keysOfItsOwnDoNot() = runTest {
        val keys = upright.copy(hardware = true)
        see(true)
        see(false, ms = 60)
        see(false, keys)
        // The screen's keyboard beside them.
        see(true, keys)
        see(false, keys)
        assertEquals(0, closed)
    }

    @Test
    fun whatMakesItCountIsAskedAtBothEnds() = runTest {
        see(true)
        counts = false
        see(false)
        see(true)
        counts = true
        see(false, ms = 60)
        counts = false
        advanceTimeBy(500)
        runCurrent()
        assertEquals(0, closed)
    }
}
