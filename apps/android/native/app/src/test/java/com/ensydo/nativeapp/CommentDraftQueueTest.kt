package com.ensydo.nativeapp

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

/** The comment typed and not sent reaches the core a moment after the typing stops; not after a log-out. */
@OptIn(ExperimentalCoroutinesApi::class)
class CommentDraftQueueTest {
    // @feature:comments.draft
    @Test
    fun theLastDraftGoesOnceTheTypingStops() = runTest {
        val sent = mutableListOf<Pair<String, String>>()
        val q = CommentDraftQueue(this) { task, body -> sent += task to body }
        q.keep("a", "H")
        advanceTimeBy(CommentDraftQueue.WAIT_MS / 2)
        q.keep("a", "Half")
        advanceTimeBy(CommentDraftQueue.WAIT_MS / 2)
        assertEquals(emptyList<Pair<String, String>>(), sent)
        // Another task's: the first one goes at once.
        q.keep("b", "Other")
        assertEquals(listOf("a" to "Half"), sent)
        advanceUntilIdle()
        assertEquals(listOf("a" to "Half", "b" to "Other"), sent)
        // Sent: at once, once.
        q.keep("b", "", now = true)
        advanceUntilIdle()
        assertEquals(listOf("a" to "Half", "b" to "Other", "b" to ""), sent)
    }

    // @feature:comments.draft
    @Test
    fun aLogOutDropsTheDraftWaitingInsteadOfWritingItBack() = runTest {
        val sent = mutableListOf<Pair<String, String>>()
        val q = CommentDraftQueue(this) { task, body -> sent += task to body }
        q.keep("a", "Half")
        q.drop()
        q.flush()
        advanceUntilIdle()
        assertEquals(emptyList<Pair<String, String>>(), sent)
    }
}
