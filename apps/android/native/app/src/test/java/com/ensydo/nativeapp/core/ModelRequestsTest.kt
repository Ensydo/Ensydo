package com.ensydo.nativeapp.core

import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Ask's requests on the phone ([ModelRequests]) against a fake model server on this machine. */
@RunWith(RobolectricTestRunner::class)
class ModelRequestsTest {
    private val asked = CopyOnWriteArrayList<String>()
    private val open = CopyOnWriteArrayList<Socket>()
    private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val arrived = CountDownLatch(1)

    /** Answers every request with [raw]; null: never answers. */
    private fun serve(raw: String?) {
        Thread {
            while (!server.isClosed) {
                val s = try { server.accept() } catch (_: Exception) { return@Thread }
                open += s
                asked += read(s.getInputStream())
                arrived.countDown()
                if (raw != null) runCatching { s.getOutputStream().write(raw.toByteArray()); s.close() }
            }
        }.apply { isDaemon = true }.start()
    }

    private fun read(input: InputStream): String {
        val text = StringBuilder()
        while (!text.endsWith("\r\n\r\n")) text.append(input.read().also { if (it < 0) return text.toString() }.toChar())
        val length = Regex("content-length: (\\d+)", RegexOption.IGNORE_CASE).find(text)?.groupValues?.get(1)?.toInt() ?: 0
        repeat(length) { text.append(input.read().toChar()) }
        return text.toString()
    }

    @After
    fun close() {
        server.close()
        open.forEach { it.close() }
    }

    private fun op(url: String, body: ByteArray, method: String = "POST") = JSONObject()
        .put("request", 7).put("method", method).put("url", url)
        .put("headers", JSONArray().put(JSONArray().put("authorization").put("Bearer fake-key")).put(JSONArray().put("content-type").put("application/json")))
        // Two bytes of another effect's before it, as in a batch.
        .put("body", JSONObject().put("\$bytes", JSONArray().put(2).put(body.size)))

    private fun url(path: String = "/v1/chat/completions") = "http://127.0.0.1:${server.localPort}$path"
    private fun ModelRequests.ask(url: String, body: String = "{}", method: String = "POST") =
        begin(op(url, body.toByteArray(), method), "xx$body".toByteArray()).answer()

    @Test
    fun sends_only_what_the_core_wrote() {
        serve("HTTP/1.1 200 OK\r\nSet-Cookie: a=b\r\nContent-Length: 4\r\nConnection: close\r\n\r\nfine")
        val requests = ModelRequests()
        val (json, body) = requests.ask(url(), """{"model":"m"}""")
        assertEquals("""{"answer":"response","status":200,"body":{"${'$'}bytes":[0,4]}}""", json)
        assertEquals("fine", String(body))
        requests.ask(url())
        val first = asked[0]
        assertTrue(first, first.startsWith("POST /v1/chat/completions HTTP/1.1\r\n"))
        assertTrue(first, first.endsWith("\r\n\r\n{\"model\":\"m\"}"))
        val names = first.substringBefore("\r\n\r\n").lines().drop(1).associate { it.substringBefore(':').lowercase() to it.substringAfter(": ").trim() }
        assertEquals("Bearer fake-key", names["authorization"])
        assertEquals(ModelRequests.AGENT, names["user-agent"])
        // (cache-control and pragma say `no-cache`: nothing of it is kept on the way.)
        val transport = setOf("user-agent", "host", "accept", "accept-encoding", "connection", "content-length", "cache-control", "pragma")
        assertEquals(emptySet<String>(), names.keys - setOf("authorization", "content-type") - transport)
        assertFalse(asked[1], asked[1].contains("cookie", ignoreCase = true))
    }

    @Test
    fun answers_a_redirect_and_does_not_follow_it() {
        serve("HTTP/1.1 307 Moved\r\nLocation: ${url("/elsewhere")}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        assertEquals(307, JSONObject(ModelRequests().ask(url()).first).getInt("status"))
        assertEquals(1, asked.size)
    }

    @Test
    fun passes_a_refusal_on_with_its_body() {
        serve("HTTP/1.1 401 No\r\nContent-Length: 3\r\nConnection: close\r\n\r\nkey")
        val (json, body) = ModelRequests().ask(url("/v1/models"), "", "GET")
        assertEquals(401, JSONObject(json).getInt("status"))
        assertEquals("key", String(body))
        assertTrue(asked[0].startsWith("GET "))
    }

    @Test
    fun plain_http_never_goes_to_the_internet() {
        val out = ModelRequests({ arrayOf(InetAddress.getByName("93.184.216.34")) })
        assertThrows(PlainHttpRefused::class.java) { out.connection("http://models.example.com/v1") }
        assertThrows(PlainHttpRefused::class.java) { out.connection("http:///models.example.com/v1") }
        assertThrows(PlainHttpRefused::class.java) { out.connection("ftp://models.example.com/v1") }
        assertEquals("failed", JSONObject(out.ask("http://models.example.com/v1").first).getString("answer"))
        assertEquals("https://models.example.com/v1", out.connection("https://models.example.com/v1").url.toString())
    }

    /** A name that gives another address the second time doesn't get the request there. */
    @Test
    fun connects_to_the_very_address_it_checked() {
        var looked = 0
        val home = ModelRequests({
            looked++
            arrayOf("93.184.216.34", "10.0.2.2").map(InetAddress::getByName).toTypedArray()
        })
        assertEquals("http://10.0.2.2:11434/v1", home.connection("http://models.lan:11434/v1").url.toString())
        assertEquals(1, looked)
    }

    @Test
    fun an_answer_too_long_is_none() {
        serve("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n" + "a".repeat(ModelRequests.MAX_BYTES + 1))
        assertEquals("failed", JSONObject(ModelRequests().ask(url()).first).getString("answer"))
    }

    @Test
    fun a_failure_names_neither_the_address_nor_the_key() {
        server.close()
        val said = ModelRequests().ask(url()).first
        assertEquals("failed", JSONObject(said).getString("answer"))
        assertFalse(said, said.contains("127.0.0.1") || said.contains("fake-key"))
    }

    @Test
    fun stopped_on_its_way_it_ends_at_once() {
        serve(null)
        val requests = ModelRequests()
        val run = requests.begin(op(url(), "{}".toByteArray()), "xx{}".toByteArray())
        val answer = CompletableFuture.supplyAsync { run.answer() }
        assertTrue(arrived.await(10, TimeUnit.SECONDS))
        requests.cancel(7)
        assertEquals("failed", JSONObject(answer.get(10, TimeUnit.SECONDS).first).getString("answer"))
    }

    /** Stopped when it was out and its answer not asked for yet, the stop was lost: Java connects again there. */
    @Test
    fun stopped_between_sending_and_reading_it_ends_at_once() {
        serve(null)
        val stopped = CountDownLatch(1)
        val out = CountDownLatch(1)
        val requests = ModelRequests(sent = { out.countDown(); stopped.await(); Thread.sleep(200) })
        val run = requests.begin(op(url(), "{}".toByteArray()), "xx{}".toByteArray())
        val answer = CompletableFuture.supplyAsync { run.answer() }
        assertTrue(out.await(10, TimeUnit.SECONDS))
        requests.cancel(7)
        stopped.countDown()
        assertEquals("failed", JSONObject(answer.get(10, TimeUnit.SECONDS).first).getString("answer"))
    }

    @Test
    fun stopped_before_it_left_it_never_does() {
        serve("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        val requests = ModelRequests()
        val run = requests.begin(op(url(), "{}".toByteArray()), "xx{}".toByteArray())
        requests.cancel(7)
        assertEquals("failed", JSONObject(run.answer().first).getString("answer"))
        assertEquals(0, asked.size)
    }

    @Test
    fun a_server_that_never_answers_is_given_up() {
        serve(null)
        assertEquals("failed", JSONObject(ModelRequests(timeoutMs = 300).ask(url()).first).getString("answer"))
    }
}
