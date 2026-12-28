package com.ensydo.nativeapp.screens

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.testing.HeldStore
import com.ensydo.nativeapp.ui.LocalWritten
import org.junit.Assert.assertEquals
import org.junit.Test

/** A page of a thing the core doesn't have: left, but not while the store still has to write it. */
class LeaveWhenGoneTest : NotesComposeTest() {
    private val store = HeldStore()
    private var state by mutableStateOf<ScreenState<String>>(ScreenState.Missing)
    private var left = 0

    private fun show() {
        store.hold()
        rule.setContent {
            CompositionLocalProvider(LocalWritten provides store::written) { LeaveWhenGone(state, below = false, onGone = { left++ }) }
        }
        rule.waitForIdle()
    }

    /** A list just made, and a store that takes 3 seconds to write it (8nq2R9Xq). */
    // @feature:lists.create
    @Test
    fun theJustMadeListsPageStaysUntilASlowStoreHasIt() {
        show()
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        assertEquals(0, left)
        store.answer()
        state = ScreenState.Ready("Garden")
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        assertEquals(0, left)
    }

    @Test
    fun whatIsNotThereOnceTheStoreAnsweredIsLeft() {
        show()
        store.answer()
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        assertEquals(1, left)
    }
}
