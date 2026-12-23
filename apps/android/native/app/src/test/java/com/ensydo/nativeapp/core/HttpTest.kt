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
