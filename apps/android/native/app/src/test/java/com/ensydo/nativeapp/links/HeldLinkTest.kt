package com.ensydo.nativeapp.links

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A link that came while signed out isn't dropped: it opens once signed in, the newest one only. */
@OptIn(ExperimentalCoroutinesApi::class)
class HeldLinkTest {
    // @feature:views.url-links
    @Test
    fun aLinkWhileSignedOutOpensOnceSignedIn() = runTest {
        val signedIn = MutableStateFlow(false)
        val opened = mutableListOf<String>()
        val held = HeldLink(this, signedIn) { opened += it }
        held.hold("https://app.ensydo.com/t/old")
        held.hold("https://app.ensydo.com/t/AbCd1234")
        advanceUntilIdle()
        assertEquals(emptyList<String>(), opened)
        assertTrue(held.holding)
        assertEquals("for the saved state", "https://app.ensydo.com/t/AbCd1234", held.url)
        signedIn.value = true
        advanceUntilIdle()
        // The newest one, once.
        assertEquals(listOf("https://app.ensydo.com/t/AbCd1234"), opened)
        assertFalse(held.holding)
        assertEquals(null, held.url)
        signedIn.value = false
        signedIn.value = true
        advanceUntilIdle()
        assertEquals(1, opened.size)
    }
}
