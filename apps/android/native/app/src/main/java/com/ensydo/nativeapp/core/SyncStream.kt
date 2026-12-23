package com.ensydo.nativeapp.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.BufferedReader
import java.io.IOException
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import kotlin.coroutines.CoroutineContext
import kotlin.math.min

/**
 * The server's event stream (`GET /api/sync/events`, server-sent events): `sync` when another
 * device pushed something this account can see, `ping` every 25 s, `ready` on connecting. The
 * web app's `readSSE` (apps/web/src/lib/native/events.ts): read with the session's token, and
 * reconnected as EventSource does (after the server's `retry:` once a stream worked, else with
 * growing pauses). A stream that goes quiet (a network switch can leave the socket hanging) is
 * dropped by the read's timeout and connected anew; a 401 (logged out) ends it. [onEvent] hears
 * each event's name and [onDrop] every connection that ended, both on [scope]'s thread.
 *
 * The reads block, on [io]: [close] closes the open connection to end one.
 */
class SyncStream(
    private val scope: CoroutineScope,
    private val open: () -> Source,
    private val onEvent: (String) -> Unit,
    private val onDrop: () -> Unit,
    private val io: CoroutineContext = Dispatchers.IO,
) {
    /** One connection's answer: its status, then its lines. */
    interface Source {
        /** Throws IOException when nothing came back. */
        val status: Int

        /** The next line, null at the end; throws IOException when the connection fails or goes quiet. */
        fun readLine(): String?

        /** Ends the connection: also from another thread, to end a read that waits. */
        fun close()
    }

    private var job: Job? = null
    private var run: Run? = null

    /** Whether a connection is kept up (between [start] and [close]). */
    val started: Boolean get() = job != null

    /** Connects, and keeps reconnecting until [close] or a 401; a new one when one runs. */
    fun start() {
        close()
        val r = Run()
        run = r
        job = scope.launch { r.loop() }
    }

    fun close() {
        job?.cancel()
        job = null
        run?.close()
        run = null
    }

    private inner class Run {
        var failures = 0

        @Volatile
        private var closed = false

        @Volatile
        private var current: Source? = null

        fun close() {
            closed = true
            // Closing a socket blocks: never on the caller's (main) thread.
            current?.let { s -> scope.launch(io) { s.close() } }
        }

        /** The server's `retry:` (spread out per app): the wait after a stream that worked. */
        var retry: Long? = null

        suspend fun loop() {
            while (true) {
                val ended = withContext(io) { connect() }
                if (ended) {
                    if (run === this) {
                        job = null
                        run = null
                    }
                    return
                }
                onDrop()
                // Like EventSource: the server's retry after a stream that worked, then the growing pauses.
                val wait = retry?.takeIf { failures == 0 } ?: RETRY_MS[min(failures, RETRY_MS.size - 1)]
                failures++
                delay(wait)
            }
        }

        /** One connection, read until it ends; true when the stream is over for good (401). */
        private fun connect(): Boolean {
            val source = try {
                open()
            } catch (e: Exception) {
                // Whatever went wrong with one connection (not only I/O) is a failed connection, never a crash.
                if (e is CancellationException) throw e
                return false
            }
            current = source
            // Closed while it connected: [close] found no connection to end.
            if (closed) {
                source.close()
                return true
            }
            try {
                val status = source.status
                if (status == 401) return true
                if (status !in 200..299) return false
                val blocks = SseBlocks()
                while (true) {
                    val line = source.readLine() ?: break
                    val block = blocks.line(line) ?: continue
                    block.retry?.let { retry = it }
                    // Not after [close]: a closed stream says nothing more.
                    block.event?.let { type -> scope.launch { if (!closed) onEvent(type) } }
                    failures = 0
                }
            } catch (e: Exception) {
                // Dropped, timed out, closed, or anything else that broke it: connected anew (unless closed).
                if (e is CancellationException) throw e
            } finally {
                source.close()
                current = null
            }
            return false
        }
    }

    companion object {
        /** The pauses before connecting again after a failed connection (EventSource's, as readSSE's). */
        val RETRY_MS = longArrayOf(1_000, 2_000, 5_000, 10_000, 30_000)

        /** The server pings every 25 s: nothing read for this long means the connection died silently. */
        const val IDLE_MS = 60_000

        /** The stream at `<server>/api/sync/events` with [token]. */
        fun http(server: String, token: () -> String?): () -> Source = {
            val conn = URL(server.trimEnd('/') + "/api/sync/events").openConnection() as HttpURLConnection
            conn.connectTimeout = 15_000
            conn.readTimeout = IDLE_MS
            conn.instanceFollowRedirects = false
            conn.setRequestProperty("Accept", "text/event-stream")
            conn.setRequestProperty("User-Agent", APP_AGENT)
            token()?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
            HttpSource(conn)
        }
    }

    private class HttpSource(private val conn: HttpURLConnection) : Source {
        private var reader: BufferedReader? = null

        override val status: Int get() = conn.responseCode

        override fun readLine(): String? {
            val r = reader ?: BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).also { reader = it }
            return r.readLine()
        }

        override fun close() {
            runCatching { conn.disconnect() }
        }
    }
}

/** An event's block of a server-sent event stream: its name and the server's `retry:`. */
data class SseBlock(val event: String?, val retry: Long?)

/** Gathers a server-sent event stream's lines into blocks (a blank line ends one). */
class SseBlocks {
    private var event: String? = null
    private var retry: Long? = null
    private var any = false

    /** The block a blank line ends, else null. */
    fun line(line: String): SseBlock? {
        if (line.isEmpty()) {
            if (!any) return null
            val block = SseBlock(event, retry)
            event = null
            retry = null
            any = false
            return block
        }
        any = true
        val colon = line.indexOf(':')
        if (colon <= 0) return null
        val value = line.substring(colon + 1).removePrefix(" ")
        when (line.substring(0, colon)) {
            "event" -> event = value
            "retry" -> retry = value.toLongOrNull()?.takeIf { it > 0 }
        }
        return null
    }
}
