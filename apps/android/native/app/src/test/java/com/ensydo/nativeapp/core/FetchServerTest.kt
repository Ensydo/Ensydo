package com.ensydo.nativeapp.core

import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/**
 * A fetch that names its `server` (Send feedback's: the app's default server) goes there, never
 * to the session's server and never with the session's token, whatever `anonymous` says.
 */
@RunWith(RobolectricTestRunner::class)
class FetchServerTest {
    /** A server that notes each request's path and Authorization header. */
    private class Server {
        val heard = CopyOnWriteArrayList<Pair<String, String?>>()
        val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        val url get() = "http://127.0.0.1:${socket.localPort}"

        init {
            thread(isDaemon = true) {
                while (!socket.isClosed) runCatching { socket.accept().use(::answer) }
            }
        }

        private fun answer(s: Socket) {
            val input = s.getInputStream().bufferedReader(Charsets.ISO_8859_1)
            val path = input.readLine().split(' ')[1]
            val head = generateSequence { input.readLine()?.ifEmpty { null } }.associate { it.substringBefore(':').lowercase() to it.substringAfter(':').trim() }
            repeat(head["content-length"]?.toInt() ?: 0) { input.read() }
            heard += path to head["authorization"]
            s.getOutputStream().write("HTTP/1.1 201 Created\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
        }
    }

    private val home = Server()
    private val feedback = Server()

    @After
    fun stop() {
        home.socket.close()
        feedback.socket.close()
    }

    private fun send(request: JSONObject): Int {
        val (server, session) = fetchTarget(request)
        return Http(home.url, "secret").send("POST", request.getString("path"), emptyList(), "{}".toByteArray(), session, server).status
    }

    // @feature:feedback.send
    @Test
    fun aNamedServerGetsItWithoutTheSession() {
        // Even a fetch that doesn't say anonymous.
        for (anonymous in listOf(true, false)) {
            val status = send(JSONObject().put("op", "fetch").put("path", "/feedback").put("anonymous", anonymous).put("server", feedback.url))
            assertEquals(201, status)
        }
        assertEquals(listOf("/api/feedback" to null, "/api/feedback" to null), feedback.heard.toList())
        assertEquals(emptyList<Pair<String, String?>>(), home.heard.toList())
    }

    // @feature:feedback.send
    @Test
    fun withoutOneItGoesToTheSessionsServer() {
        send(JSONObject().put("op", "fetch").put("path", "/feedback").put("server", JSONObject.NULL))
        send(JSONObject().put("op", "fetch").put("path", "/usage").put("anonymous", true))
        assertEquals(listOf("/api/feedback" to "Bearer secret", "/api/usage" to null), home.heard.toList())
        assertEquals(emptyList<Pair<String, String?>>(), feedback.heard.toList())
        assertNull(fetchTarget(JSONObject().put("server", "")).first)
    }
}
