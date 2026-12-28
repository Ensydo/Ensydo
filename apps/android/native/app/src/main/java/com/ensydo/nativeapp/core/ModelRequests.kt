package com.ensydo.nativeapp.core

import androidx.annotation.VisibleForTesting
import com.ensydo.nativeapp.LinkTitles
import java.io.IOException
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.Proxy
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/**
 * Carries out the core's `model` effect (`ModelOp`, crates/ensydo-core/src/features/ask/request.rs):
 * a request to the model the person picked for Ask, which holds their key and their tasks. So
 * nothing beside what the core wrote goes along (no session, no cookies), it goes to that address
 * only (a redirect is answered, never followed), over plain http only to this phone or its own
 * network, and neither the address, the headers nor a body is logged or put into an error.
 *
 * [begin] and [cancel] are called on the core's thread, [Run.answer] on one of the caller's.
 */
internal class ModelRequests(
    private val resolve: (String) -> Array<InetAddress> = InetAddress::getAllByName,
    private val timeoutMs: Long = TIMEOUT_MS,
    /** Called once the request is out, its answer not asked for yet: the tests stop here. */
    @param:VisibleForTesting private val sent: () -> Unit = {},
) {
    private val running = ConcurrentHashMap<Long, Run>()

    /** Takes up a `send`, so that a [cancel] from now on finds it. [bytes]: the batch's. */
    fun begin(op: JSONObject, bytes: ByteArray): Run {
        val headers = op.getJSONArray("headers").let { all ->
            (0 until all.length()).map { i -> all.getJSONArray(i).let { it.getString(0) to it.getString(1) } }
        }
        val body = op.getJSONObject("body").getJSONArray("\$bytes").let { at ->
            bytes.copyOfRange(at.getInt(0), at.getInt(0) + at.getInt(1))
        }
        val number = op.getLong("request")
        return Run(number, op.getString("method"), op.getString("url"), headers, body).also { running[number] = it }
    }

    /** Breaks request [number] off; [Run.answer] then ends with a failure. */
    fun cancel(number: Long) {
        running[number]?.stop()
    }

    /** Breaks all of them off: the core they answer is closing. */
    fun close() = running.values.forEach { it.stop() }

    inner class Run internal constructor(
        private val number: Long,
        private val method: String,
        private val url: String,
        private val headers: List<Pair<String, String>>,
        private val body: ByteArray,
    ) {
        private var stopped = false
        private var open: HttpURLConnection? = null

        /** Closing a TLS connection writes to it, so never on the caller's thread. */
        internal fun stop() {
            synchronized(this) { stopped = true }
            breaker.execute(::breakOff)
        }

        /**
         * Closes the connection, again and again until [send] has ended: before it's connected there is
         * nothing to close yet, and between sending and reading Java's connects once more.
         */
        private fun breakOff() {
            val conn = synchronized(this) { open } ?: return
            runCatching { conn.disconnect() }
            breaker.schedule(::breakOff, AGAIN_MS, TimeUnit.MILLISECONDS)
        }

        /** Keeps [conn] for [breakOff]; throws when that came first. */
        private fun hold(conn: HttpURLConnection) = synchronized(this) {
            if (stopped) throw IOException("stopped")
            open = conn
        }

        /** Sends it and waits: the core's `Answer::Response` whatever the status, or `Answer::Failed`. Never throws. */
        fun answer(): Pair<String, ByteArray> = try {
            val (status, got) = send()
            if (synchronized(this) { stopped }) throw IOException("stopped")
            """{"answer":"response","status":$status,"body":{"${'$'}bytes":[0,${got.size}]}}""" to got
        } catch (e: Exception) {
            // The kind only: a message can name the address or a header's value.
            Driver.failed("model: ${e::class.simpleName}") to ByteArray(0)
        } finally {
            running.remove(number)
        }

        private fun send(): Pair<Int, ByteArray> {
            val conn = connection(url)
            hold(conn)
            val deadline = System.currentTimeMillis() + timeoutMs
            val late = breaker.schedule(::breakOff, timeoutMs, TimeUnit.MILLISECONDS)
            try {
                conn.requestMethod = method
                conn.instanceFollowRedirects = false
                conn.useCaches = false
                conn.connectTimeout = CONNECT_MS.coerceAtMost(timeoutMs).toInt()
                conn.readTimeout = timeoutMs.toInt()
                for ((name, value) in headers) conn.setRequestProperty(name, value)
                conn.setRequestProperty("User-Agent", AGENT)
                if (method != "GET") {
                    conn.doOutput = true
                    conn.setFixedLengthStreamingMode(body.size)
                    conn.outputStream.use { it.write(body) }
                }
                sent()
                val status = conn.responseCode
                val stream = if (status >= 400) conn.errorStream else conn.inputStream
                return status to (stream?.let { CalendarFetch.readCapped(it, MAX_BYTES, deadline) } ?: ByteArray(0))
            } finally {
                late.cancel(false)
                synchronized(this) { open = null }
                conn.disconnect()
            }
        }
    }

    /**
     * https as it is; plain http only to an address of this phone or its own network, and to
     * exactly the address that was looked at: a second lookup could give another one
     * ([serverConnection] allows that, for a server that knows only its session).
     */
    internal fun connection(url: String): HttpURLConnection {
        val u = URL(url)
        if (u.protocol.equals("https", ignoreCase = true)) return u.openConnection() as HttpURLConnection
        if (!u.protocol.equals("http", ignoreCase = true) || u.host.isEmpty()) throw PlainHttpRefused()
        val own = resolve(u.host).firstOrNull { !LinkTitles.isPublic(it) } ?: throw PlainHttpRefused()
        val address = own.hostAddress!!
        val at = URL("http", if (':' in address) "[$address]" else address, u.port, u.file)
        return (at.openConnection(Proxy.NO_PROXY) as HttpURLConnection).apply { setRequestProperty("Host", u.authority) }
    }

    companion object {
        /** The most taken of an answer (after decompression). */
        const val MAX_BYTES = 4 * 1024 * 1024

        /** For the whole request: a model at home can take minutes, and the person can stop it. */
        const val TIMEOUT_MS = 10 * 60_000L

        private const val CONNECT_MS = 20_000L

        /** Between two tries to break a request off. */
        private const val AGAIN_MS = 100L

        /** Says nothing of the phone or the app's version. */
        const val AGENT = "Ensydo"

        /** Ends connections, stopped or late. */
        private val breaker: ScheduledExecutorService =
            Executors.newSingleThreadScheduledExecutor { Thread(it, "ensydo-model-stop").apply { isDaemon = true } }
    }
}
