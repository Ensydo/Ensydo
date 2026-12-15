package com.ensydo.nativeapp.core

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** What came back from the server: any status, with its body. */
class HttpResponse(val status: Int, val body: ByteArray) {
    val text: String get() = body.toString(Charsets.UTF_8)
}

/**
 * The shell's HTTP: requests go to `<server>/api<path>` with the session's Bearer token, as the
 * Capacitor app sends them (apps/android/README.md). The core decides what to send (its
 * `ServerOp.Fetch`); this only carries it out. Blocking: call it off the main thread.
 */
class Http(server: String, @Volatile var token: String? = null) {
    private val base = server.trimEnd('/') + "/api"

    /** Throws IOException when nothing came back (offline, a timeout). */
    fun send(method: String, path: String, headers: List<Pair<String, String>> = emptyList(), body: ByteArray? = null): HttpResponse {
        val conn = URL(base + path).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 15_000
            conn.readTimeout = 60_000
            conn.instanceFollowRedirects = false
            token?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
            for ((name, value) in headers) conn.setRequestProperty(name, value)
            if (body != null && method != "GET") {
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(body.size)
                conn.outputStream.use { it.write(body) }
            }
            val status = conn.responseCode
            val stream = if (status >= 400) conn.errorStream else conn.inputStream
            val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
            return HttpResponse(status, bytes)
        } catch (e: IOException) {
            throw e
        } finally {
            conn.disconnect()
        }
    }

    fun json(method: String, path: String, body: String? = null): HttpResponse = send(
        method,
        path,
        if (body != null) listOf("content-type" to "application/json") else emptyList(),
        body?.toByteArray(Charsets.UTF_8),
    )
}
