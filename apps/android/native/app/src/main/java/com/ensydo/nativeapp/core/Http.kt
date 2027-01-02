package com.ensydo.nativeapp.core

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLConnection
import java.util.concurrent.atomic.AtomicBoolean

/**
 * How the app names itself to its server, which lists it by that under Signed in ("Android app";
 * crates/ensydo-kernel/src/devices.rs `device_of`). Android's own agent would read as a browser.
 */
internal const val APP_AGENT = "Android app"

/** What came back from the server: any status, with its body. */
class HttpResponse(val status: Int, val body: ByteArray) {
    val text: String get() = body.toString(Charsets.UTF_8)
}

/**
 * A request the server hasn't answered yet, which another thread may give up ([cut]). Whichever comes first
 * counts, the answer's status or the cut: the request ends with the one or the other, never both.
 */
class Unanswered {
    private val decided = AtomicBoolean()

    @Volatile
    private var conn: HttpURLConnection? = null

    /** The request goes out on [c] now. */
    internal fun sentOn(c: HttpURLConnection) {
        conn = c
        if (decided.get()) throw IOException("given up")
    }

    /** Its answer began, or it ended without one: no longer to be cut. False when it was cut before. */
    internal fun over(): Boolean = decided.compareAndSet(false, true)

    /** Closes its connection, so it fails as if offline; nothing once its answer began. Off the main thread. */
    fun cut() {
        if (decided.compareAndSet(false, true)) conn?.disconnect()
    }
}

/**
 * The shell's HTTP: requests go to `<server>/api<path>` with the session's Bearer token, as the
 * Capacitor app sends them (apps/android/README.md). The core decides what to send (its
 * `ServerOp.Fetch`); this only carries it out. Blocking: call it off the main thread.
 */
class Http(server: String, @Volatile var token: String? = null) : TransferNet {
    private val base = server.trimEnd('/') + "/api"

    /** The server's host: its passkeys' RP ID when it names none (the web's `passkeyHost()`). */
    val host: String = runCatching { URL(server).host }.getOrDefault("")

    override fun upload(method: String, path: String, headers: List<Pair<String, String>>, file: File, sent: (Long, Long) -> Unit): HttpResponse {
        val conn = open(URL(base + path)) as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 15_000
            conn.readTimeout = 120_000
            conn.instanceFollowRedirects = false
            token?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
            conn.setRequestProperty("User-Agent", APP_AGENT)
            for ((name, value) in headers) conn.setRequestProperty(name, value)
            val total = file.length()
            conn.doOutput = true
            conn.setFixedLengthStreamingMode(total)
            val source = try {
                file.inputStream()
            } catch (e: IOException) {
                throw LocalFileException(e)
            }
            conn.outputStream.use { out ->
                source.use { input ->
                    val buf = ByteArray(64 * 1024)
                    var done = 0L
                    var shown = -1L
                    while (true) {
                        val n = try {
                            input.read(buf)
                        } catch (e: IOException) {
                            throw LocalFileException(e)
                        }
                        if (n < 0) break
                        out.write(buf, 0, n)
                        done += n
                        // At most every 2%, not per buffer.
                        if (done == total || done - shown >= total / 50) {
                            shown = done
                            sent(done, total)
                        }
                    }
                }
            }
            val status = conn.responseCode
            val stream = if (status >= 400) conn.errorStream else conn.inputStream
            return HttpResponse(status, stream?.use { it.readBytes() } ?: ByteArray(0))
        } finally {
            conn.disconnect()
        }
    }

    override fun download(path: String, headers: List<Pair<String, String>>, file: File): HttpResponse {
        val conn = open(URL(base + path)) as HttpURLConnection
        try {
            conn.connectTimeout = 15_000
            conn.readTimeout = 120_000
            conn.instanceFollowRedirects = false
            token?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
            conn.setRequestProperty("User-Agent", APP_AGENT)
            for ((name, value) in headers) conn.setRequestProperty(name, value)
            val status = conn.responseCode
            if (status !in 200..299) {
                return HttpResponse(status, conn.errorStream?.use { it.readBytes() } ?: ByteArray(0))
            }
            val out = try {
                file.outputStream()
            } catch (e: IOException) {
                throw LocalFileException(e)
            }
            out.use { o ->
                conn.inputStream.use { input ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        try {
                            o.write(buf, 0, n)
                        } catch (e: IOException) {
                            throw LocalFileException(e)
                        }
                    }
                }
            }
            return HttpResponse(status, ByteArray(0))
        } finally {
            conn.disconnect()
        }
    }

    /**
     * Throws IOException when nothing came back (offline, a timeout). [session]: false sends it
     * without the session's token. [server]: another server than the session's (feedback goes to
     * the app's default one): never with the session's token. [unanswered]: gives it up from outside.
     */
    fun send(method: String, path: String, headers: List<Pair<String, String>> = emptyList(), body: ByteArray? = null, session: Boolean = true, server: String? = null, unanswered: Unanswered? = null): HttpResponse {
        val conn = open(URL((server?.let { it.trimEnd('/') + "/api" } ?: base) + path)) as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 15_000
            conn.readTimeout = 60_000
            conn.instanceFollowRedirects = false
            unanswered?.sentOn(conn)
            if (session && server == null) token?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
            conn.setRequestProperty("User-Agent", APP_AGENT)
            for ((name, value) in headers) conn.setRequestProperty(name, value)
            if (body != null && method != "GET") {
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(body.size)
                conn.outputStream.use { it.write(body) }
            }
            val status = conn.responseCode
            if (unanswered?.over() == false) throw IOException("given up")
            val stream = if (status >= 400) conn.errorStream else conn.inputStream
            val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
            return HttpResponse(status, bytes)
        } catch (e: IOException) {
            throw e
        } finally {
            // Before the connection is let go: a cut later could hit another request's.
            unanswered?.over()
            conn.disconnect()
        }
    }

    fun json(method: String, path: String, body: String? = null): HttpResponse = send(
        method,
        path,
        if (body != null) listOf("content-type" to "application/json") else emptyList(),
        body?.toByteArray(Charsets.UTF_8),
    )

    companion object {
        /** Tests go through Android's own client where the JVM's differs (its answer to a refused request has no body). */
        internal var open: (URL) -> URLConnection = { serverConnection(it.toString()) }
    }
}
