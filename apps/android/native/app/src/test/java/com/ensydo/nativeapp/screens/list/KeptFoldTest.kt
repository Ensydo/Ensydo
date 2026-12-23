package com.ensydo.nativeapp.screens.list

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class KeptFoldTest {
    @Test
    fun whatWasKeptIsReadBack() = runTest {
        val fold = KeptFold(MemFolds(setOf("schedule:today")), "schedule:today", this, StandardTestDispatcher(testScheduler))
        advanceUntilIdle()
        assertTrue(fold.folded.value)
    }

    @Test
    fun aToggleBeforeTheReadIsNotTakenBack() = runTest {
        val store = MemFolds()
        val fold = KeptFold(store, "schedule:today", this, StandardTestDispatcher(testScheduler))
        // Tapped before the kept keys came back (they say unfolded).
        fold.toggle()
        advanceUntilIdle()
        assertTrue(fold.folded.value)
        assertEquals(setOf("schedule:today"), store.keys)
    }
}
