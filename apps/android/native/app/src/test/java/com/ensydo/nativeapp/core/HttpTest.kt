package com.ensydo.nativeapp.core

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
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

/** A request given up while it waits (VPnHgBvN), through the phone's client. */
@org.junit.runner.RunWith(org.robolectric.RobolectricTestRunner::class)
class UnansweredTest {
    private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val http = Http("http://127.0.0.1:${socket.localPort}", "token")
    private val asked = CopyOnWriteArrayList<String>()

    @org.junit.Before
    fun use() = AndroidHttp.use()

    @After
    fun stop() {
        AndroidHttp.letGo()
        socket.close()
    }

    /** Answers each request with [work], once its body is there. */
    private fun serve(work: (Socket) -> Unit) = thread(isDaemon = true) {
        while (!socket.isClosed) {
            val s = runCatching { socket.accept() }.getOrNull() ?: break
            thread(isDaemon = true) {
                runCatching {
                    s.use {
                        val input = s.getInputStream().bufferedReader(Charsets.ISO_8859_1)
                        // (More than one on a connection the client keeps.)
                        while (true) {
                            asked += input.readLine() ?: break
                            while (!input.readLine().isNullOrEmpty()) Unit
                            repeat(4) { input.read() }
                            work(s)
                        }
                    }
                }
            }
        }
    }

    private fun Socket.say(text: String) = getOutputStream().run { write(text.toByteArray()); flush() }

    /** The request's end: its answer's text, or the failure. */
    private fun send(u: Unanswered) = runCatching { http.send("POST", "/sync/pull", body = byteArrayOf(1, 2, 3, 4), unanswered = u).text }

    private fun until(test: () -> Boolean) {
        val end = System.nanoTime() + 10_000_000_000
        while (!test()) {
            check(System.nanoTime() < end) { "never" }
            Thread.sleep(5)
        }
    }

    @Test
    fun oneThatHangsFailsAtOnceAndIsntSentAgain() {
        val never = CountDownLatch(1)
        serve { never.await() }
        val u = Unanswered()
        val end = CopyOnWriteArrayList<Result<String>>()
        val t = thread { end += send(u) }
        until { asked.size == 1 }
        u.cut()
        t.join(10_000)
        assertTrue(end.single().exceptionOrNull() is IOException)
        assertEquals(1, asked.size)
        never.countDown()
    }

    @Test
    fun oneWhoseAnswerBeganIsReadToItsEnd() {
        val cut = CountDownLatch(1)
        serve { s ->
            s.say("HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\nabc")
            cut.await(10, TimeUnit.SECONDS)
            s.say("def")
        }
        val u = Unanswered()
        val end = CopyOnWriteArrayList<Result<String>>()
        val t = thread { end += send(u) }
        // (Only its status, read, ends the time it can be given up.)
        until { UnansweredProbe.over(u) }
        u.cut()
        cut.countDown()
        t.join(10_000)
        assertEquals("abcdef", end.single().getOrThrow())
    }

    /** Given up as the answer arrives: the answer whole or the failure, and the next request, on a connection kept, is untouched. */
    @Test
    fun givenUpAsTheAnswerArrivesItEndsOneWay() {
        serve { s -> s.say("HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nabc") }
        repeat(300) { n ->
            val u = Unanswered()
            val cutter = thread { Thread.sleep(0, (n % 60) * 15_000); u.cut() }
            val first = send(u)
            cutter.join()
            first.exceptionOrNull()?.let { assertTrue("$it", it is IOException) } ?: assertEquals("abc", first.getOrThrow())
            assertEquals("abc", send(Unanswered()).getOrThrow())
        }
    }

    @Test
    fun givenUpBeforeItWentOutItNeverDoes() {
        serve { s -> s.say("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n") }
        assertNull(send(Unanswered().apply { cut() }).getOrNull())
        assertEquals(0, asked.size)
    }
}

/** Whether a request is decided, without deciding it. */
private object UnansweredProbe {
    private val decided = Unanswered::class.java.getDeclaredField("decided").apply { isAccessible = true }

    fun over(u: Unanswered) = (decided.get(u) as java.util.concurrent.atomic.AtomicBoolean).get()
}
