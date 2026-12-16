package com.ensydo.nativeapp

import com.ensydo.nativeapp.core.ListView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class WithViewTest {
    private val signedIn = UiState(phase = Phase.Ready, spaceId = "user", loading = true)

    @Test
    fun takesTheOpenListsView() {
        val next = signedIn.withView(ListView("user", emptyList(), loading = false, error = null))
        assertEquals("user", next.spaceId)
        assertEquals("user", next.tasksSpace)
        assertFalse(next.loading)
    }

    /** The smoke's flake: the Inbox opened, then the account space's render arrived and won. */
    @Test
    fun dropsAViewOfAListOpenedBefore() {
        val inboxAsked = signedIn.copy(spaceId = "inbox", loading = true)
        val next = inboxAsked.withView(ListView("user", emptyList(), loading = false, error = null))
        assertEquals("inbox", next.spaceId)
        assertEquals(inboxAsked, next)
    }
}
