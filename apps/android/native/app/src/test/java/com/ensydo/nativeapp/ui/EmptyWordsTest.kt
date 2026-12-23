package com.ensydo.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Test

/** An empty page's words, split as the web's `EmptyState.svelte` does. */
class EmptyWordsTest {
    @Test
    fun `the first sentence is the heading without its full stop, the rest the line under it`() {
        assertEquals("The trash is empty" to "", emptyWords("The trash is empty."))
        assertEquals("No archived lists" to "Archive one. It stays.", emptyWords("No archived lists. Archive one. It stays."))
    }

    @Test
    fun `a question keeps its mark, and words without a stop stay whole`() {
        assertEquals("What's up next?" to "Tap +.", emptyWords("What's up next? Tap +."))
        assertEquals("Noch keine Listen" to "", emptyWords("Noch keine Listen"))
    }
}
