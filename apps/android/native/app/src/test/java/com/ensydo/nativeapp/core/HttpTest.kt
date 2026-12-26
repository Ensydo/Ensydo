package com.ensydo.nativeapp.core

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/** What every request to the server carries. */
class HttpTest {
    private val agents = CopyOnWriteArrayList<String?>()
    private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))

    init {
        thread(isDaemon = true) {
            while (!socket.isClosed) runCatching { socket.accept().use(::answer) }
        }
    }

    private fun answer(s: Socket) {
        val input = s.getInputStream().bufferedReader(Charsets.ISO_8859_1)
        val head = generateSequence { input.readLine()?.ifEmpty { null } }.drop(1).associate { it.substringBefore(':').lowercase() to it.substringAfter(':').trim() }
        repeat(head["content-length"]?.toInt() ?: 0) { input.read() }
        agents += head["user-agent"]
        s.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
    }

    @After
    fun stop() = socket.close()

    // @feature:account.logout-others
    /** The server lists the session by this name (devices.rs): without it this phone read "Browser on Android". */
    @Test
    fun theServerHearsThatItsTheAndroidApp() {
        val http = Http("http://127.0.0.1:${socket.localPort}", "token")
        val file = File.createTempFile("http", ".bin").apply { writeBytes(byteArrayOf(1, 2, 3)) }
        try {
            http.json("POST", "/login", "{}")
            http.upload("PUT", "/file", emptyList(), file) { _, _ -> }
            http.download("/file", emptyList(), file)
        } finally {
            file.delete()
        }
        assertEquals(List(3) { "Android app" }, agents.toList())
    }
}

/** Requests through the HTTP client a phone has (the framework's OkHttp), not the JVM's. */
internal object AndroidHttp {
    private val opened = Http.open

    fun use() {
        val handler = Class.forName("com.android.okhttp.HttpHandler").getDeclaredConstructor().newInstance() as java.net.URLStreamHandler
        Http.open = { java.net.URL(null, it.toString(), handler).openConnection() }
    }

    fun letGo() {
        Http.open = opened
    }
}

@org.junit.runner.RunWith(org.robolectric.RobolectricTestRunner::class)
class HttpRefusedTest {
    // @feature:account.login
    /** Why the server refused a request with a body is read on a phone: only its own word ends a session (Kg28w9cn). */
    @Test
    fun aRefusedRequestSaysWhy() {
        val why = """{"error":"unauthenticated"}"""
        ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")).use { socket ->
            thread(isDaemon = true) {
                socket.accept().use { s ->
                    val input = s.getInputStream().bufferedReader(Charsets.ISO_8859_1)
                    while (!input.readLine().isNullOrEmpty()) Unit
                    repeat(4) { input.read() }
                    s.getOutputStream().write("HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: ${why.length}\r\nConnection: close\r\n\r\n$why".toByteArray())
                }
            }
            AndroidHttp.use()
            try {
                val answer = Http("http://127.0.0.1:${socket.localPort}", "token").send("POST", "/sync/pull", body = byteArrayOf(1, 2, 3, 4))
                assertEquals(401 to why, answer.status to answer.text)
            } finally {
                AndroidHttp.letGo()
            }
        }
    }
}
