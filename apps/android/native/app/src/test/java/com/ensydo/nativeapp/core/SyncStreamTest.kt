package com.ensydo.nativeapp.core

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/** The server's event stream as the web's readSSE reads it (events.ts). */
@OptIn(ExperimentalCoroutinesApi::class)
class SyncStreamTest {
    /** A connection answering [status] with [lines], then ending (or failing, with [fail]). */
    private class Fake(override val status: Int, lines: List<String>, val fail: Boolean = false) : SyncStream.Source {
        private val left = ArrayDeque(lines)
        var closed = false

        override fun readLine(): String? {
            if (closed) throw IOException("closed")
            return left.removeFirstOrNull() ?: if (fail) throw IOException("dropped") else null
        }

        override fun close() {
            closed = true
        }
    }

    private class Setup(scope: TestScope, val answers: ArrayDeque<() -> SyncStream.Source>) {
        val events = mutableListOf<String>()
        var drops = 0
        var opened = 0
        val stream = SyncStream(scope, {
            opened++
            answers.removeFirstOrNull()?.invoke() ?: throw IOException("offline")
        }, { events += it }, { drops++ }, io = scope.coroutineContext)
    }

    @Test
    fun saysEachEventsNameAndReconnectsAfterTheServersRetry() = runTest {
        val s = Setup(this, ArrayDeque(listOf(
            { Fake(200, listOf("event: ready", "data: ", "retry: 1234", "", "event: ping", "data: ", "", "event: sync", "data: ", "")) },
            { Fake(200, listOf("event: ready", "data: ", "")) },
        )))
        s.stream.start()
        runCurrent()
        assertEquals(listOf("ready", "ping", "sync"), s.events)
        assertEquals(1, s.drops)
        // The stream worked: the server's retry, not the first growing pause.
        advanceTimeBy(1_233)
        runCurrent()
        assertEquals(1, s.opened)
        advanceTimeBy(1)
        runCurrent()
        assertEquals(2, s.opened)
        assertEquals(listOf("ready", "ping", "sync", "ready"), s.events)
        s.stream.close()
    }

    @Test
    fun failedConnectionsAreTriedAgainWithGrowingPauses() = runTest {
        val s = Setup(this, ArrayDeque(listOf({ Fake(502, emptyList()) })))
        s.stream.start()
        runCurrent()
        assertEquals(1, s.opened)
        for ((i, wait) in SyncStream.RETRY_MS.withIndex()) {
            advanceTimeBy(wait)
            runCurrent()
            assertEquals(i + 2, s.opened)
        }
        // Capped at the last pause.
        advanceTimeBy(SyncStream.RETRY_MS.last())
        runCurrent()
        assertEquals(SyncStream.RETRY_MS.size + 2, s.opened)
        assertEquals(s.opened, s.drops)
        s.stream.close()
    }

    @Test
    fun aDroppedStreamIsConnectedAgain() = runTest {
        val s = Setup(this, ArrayDeque(listOf(
            { Fake(200, listOf("event: ready", ""), fail = true) },
            { Fake(200, listOf("event: ready", "")) },
        )))
        s.stream.start()
        runCurrent()
        assertEquals(1, s.drops)
        advanceTimeBy(SyncStream.RETRY_MS[0])
        runCurrent()
        assertEquals(listOf("ready", "ready"), s.events)
        s.stream.close()
    }

    @Test
    fun aLoggedOutSessionEndsIt() = runTest {
        val s = Setup(this, ArrayDeque(listOf({ Fake(401, emptyList()) })))
        s.stream.start()
        runCurrent()
        assertFalse(s.stream.started)
        advanceTimeBy(60_000)
        runCurrent()
        assertEquals(1, s.opened)
        assertEquals(0, s.drops)
    }

    @Test
    fun closedItConnectsNoMore() = runTest {
        val s = Setup(this, ArrayDeque())
        s.stream.start()
        runCurrent()
        assertTrue(s.stream.started)
        s.stream.close()
        assertFalse(s.stream.started)
        advanceTimeBy(60_000)
        runCurrent()
        assertEquals(1, s.opened)
    }

    @Test
    fun blocksEndAtABlankLine() {
        val b = SseBlocks()
        assertEquals(null, b.line(""))
        assertEquals(null, b.line(": a comment"))
        assertEquals(SseBlock(null, null), b.line(""))
        assertEquals(null, b.line("event:sync"))
        assertEquals(null, b.line("retry: x"))
        assertEquals(SseBlock("sync", null), b.line(""))
        assertEquals(null, b.line("data: "))
        assertEquals(SseBlock(null, null), b.line(""))
    }

    // Anything that breaks one connection (not only I/O) is a failed connection that's tried
    // again, never a crash of the app.
    // @feature:sync.live
    @Test
    fun aConnectionThatBreaksInAnyWayIsTriedAgain() = runTest {
        val broken = object : SyncStream.Source {
            override val status = 200
            override fun readLine(): String = throw IllegalStateException("broken")
            override fun close() {}
        }
        val s = Setup(this, ArrayDeque(listOf({ broken }, { throw SecurityException("no network") })))
        s.stream.start()
        runCurrent()
        assertEquals(1, s.drops)
        advanceTimeBy(SyncStream.RETRY_MS[0])
        runCurrent()
        assertEquals(2, s.opened)
        assertEquals(2, s.drops)
        s.stream.close()
    }

    // Closed, it says nothing more, even an event it read just before.
    // @feature:sync.live
    @Test
    fun aClosedStreamSaysNothingMore() = runTest {
        lateinit var s: Setup
        val lines = ArrayDeque(listOf("event: sync", "data: ", ""))
        val closing = object : SyncStream.Source {
            override val status = 200
            override fun readLine(): String? = lines.removeFirstOrNull() ?: run {
                // The event is read and on its way: the app closes the stream now.
                s.stream.close()
                null
            }
            override fun close() {}
        }
        s = Setup(this, ArrayDeque(listOf({ closing })))
        s.stream.start()
        runCurrent()
        assertEquals(emptyList<String>(), s.events)
    }
}
