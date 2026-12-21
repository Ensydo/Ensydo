package com.ensydo.nativeapp.core

import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.util.zip.GZIPOutputStream
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A calendar's fetch ([CalendarFetch]), the cases of packages/kernel/test/calendar-fetch.test.ts
 * that apply: the headers, Basic auth from the link, the validators, the links refused, redirects,
 * the host's refusals, the transport's failures; then the platform's HTTP against a local server
 * (a few lines over a socket, no new dependency): a 304, gzip, too large, a redirect loop.
 */
// @feature:calendars.events-in-today
class CalendarFetchTest {
    private val ics = "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n"

    private class Answer(val status: Int, val headers: Map<String, String> = emptyMap(), val body: String = "")

    /** A host that answers in turn, and what it was asked. */
    private class Host(vararg answers: Answer) {
        val left = ArrayDeque(answers.toList())
        val asked = mutableListOf<CalendarFetch.Request>()
        val transport = CalendarFetch.Transport { url, headers, _ ->
            asked += CalendarFetch.Request(url, headers)
            val a = left.removeFirstOrNull() ?: Answer(500)
            object : CalendarFetch.Hop {
                override val status = a.status
                override fun header(name: String) = a.headers.entries.firstOrNull { it.key.equals(name, true) }?.value
                override fun body() = a.body.toByteArray()
            }
        }
    }

    private fun CalendarFetch.Request.header(name: String) = headers.firstOrNull { it.first == name }?.second

    @Test
    fun givesTheCalendarWithItsETagAndLastModified() {
        val h = Host(Answer(200, mapOf("ETag" to "\"v1\"", "Last-Modified" to "Thu, 03 Dec 2026 10:00:00 GMT"), ics))
        val res = CalendarFetch.fetch("https://cal.example/a.ics", null, null, h.transport) as CalendarFetch.Result.Fetched
        assertEquals(200, res.status)
        assertEquals("\"v1\"", res.etag)
        assertEquals("Thu, 03 Dec 2026 10:00:00 GMT", res.lastModified)
        assertEquals(ics, String(res.body))
        assertTrue(h.asked[0].header("accept")!!.contains("text/calendar"))
        assertEquals("ensydo-calendar/1 (+https://ensydo.com)", h.asked[0].header("user-agent"))
        assertNull(h.asked[0].header("authorization"))
        assertNull(h.asked[0].header("if-none-match"))
    }

    @Test
    fun asksWithWhatItHasAndPassesA304On() {
        val h = Host(Answer(304, mapOf("etag" to "\"v1\"")))
        val res = CalendarFetch.fetch("https://cal.example/a.ics", "\"v1\"", "Thu, 03 Dec 2026 10:00:00 GMT", h.transport)
            as CalendarFetch.Result.Fetched
        assertEquals(304, res.status)
        assertEquals(0, res.body.size)
        assertEquals("\"v1\"", res.etag)
        assertNull(res.lastModified)
        assertEquals("\"v1\"", h.asked[0].header("if-none-match"))
        assertEquals("Thu, 03 Dec 2026 10:00:00 GMT", h.asked[0].header("if-modified-since"))
    }

    @Test
    fun readsWebcalAsHttpsAndTurnsCredentialsIntoBasicAuth() {
        val h = Host(Answer(200, body = ics))
        CalendarFetch.fetch(" webcal://me:p%C3%A4ss@cal.example/a.ics ", null, null, h.transport)
        assertEquals("https://cal.example/a.ics", h.asked[0].url)
        assertEquals("Basic bWU6cMOkc3M=", h.asked[0].header("authorization"))
    }

    @Test
    fun theRequestKeepsThePathAndQueryAndDropsTheCredentials() {
        val req = CalendarFetch.request(URI("https://u@cal.example:8443/x/a.ics?token=a%20b#frag"), null, null)
        assertEquals("https://cal.example:8443/x/a.ics?token=a%20b", req.url)
        assertEquals("Basic dTo=", req.header("authorization"))
        assertEquals("https://cal.example/", CalendarFetch.request(CalendarFetch.link("https://cal.example")!!, null, null).url)
        assertEquals("ä b+", CalendarFetch.percentDecode("%C3%A4 b+"))
    }

    /** As the web's `new URL()` reads a link, which `java.net.URI` alone would refuse or misread. */
    @Test
    fun readsLinksAsTheWebsUrlParserDoes() {
        fun url(raw: String) = CalendarFetch.request(CalendarFetch.link(raw)!!, null, null).url
        assertEquals("https://cal.example/my%20cal%7Cx%7B1%7D.ics?a=%C3%A4", url("https://cal.example/my cal|x{1}.ics?a=ä"))
        assertEquals("https://xn--bcher-kva.example/a.ics", url("https://Bücher.example/a.ics"))
        assertEquals("https://cal.example/a%20b", url("https://cal.example/a%20b"))
        assertEquals("https://cal.example/50%25", url("https://cal.example/50%"))
        assertEquals("https://cal.example/?token=x", url("https://cal.example?token=x"))
        assertEquals("https://cal.example/x/a.ics", url("https://cal.example\\x\\a.ics"))
        assertEquals("http://[::1]:8080/a.ics", url("http://[::1]:8080/a.ics"))
        assertEquals("Basic bWUgeW91OnA=", CalendarFetch.request(CalendarFetch.link("https://me you:p@cal.example/")!!, null, null).headers.first { it.first == "authorization" }.second)
        assertNull(CalendarFetch.link("https://cal.example:port/a.ics"))
    }

    @Test
    fun aRedirectResolvesAgainstAHostWithoutAPath() {
        val h = Host(Answer(302, mapOf("location" to "x.ics")), Answer(302, mapOf("location" to "/a b.ics")), Answer(200, body = ics))
        CalendarFetch.fetch("https://cal.example", null, null, h.transport)
        assertEquals(listOf("https://cal.example/", "https://cal.example/x.ics", "https://cal.example/a%20b.ics"), h.asked.map { it.url })
    }

    @Test
    fun refusesWhatIsntAnHttpLink() {
        val h = Host()
        for (url in listOf("ftp://cal.example/a.ics", "not a link", "file:///etc/passwd", "https://", "mailto:me@cal.example")) {
            assertEquals(url, CalendarFetch.Result.Failed("invalid_url"), CalendarFetch.fetch(url, null, null, h.transport))
        }
        assertEquals(emptyList<CalendarFetch.Request>(), h.asked)
    }

    @Test
    fun followsUpTo5RedirectsRelativeOnesToo() {
        val h = Host(
            Answer(301, mapOf("location" to "/b.ics")),
            Answer(302, mapOf("location" to "https://other.example/c.ics")),
            Answer(200, body = ics),
        )
        assertEquals(200, (CalendarFetch.fetch("https://cal.example/a.ics", null, null, h.transport) as CalendarFetch.Result.Fetched).status)
        assertEquals(listOf("https://cal.example/a.ics", "https://cal.example/b.ics", "https://other.example/c.ics"), h.asked.map { it.url })

        val loop = Host(*Array(7) { Answer(302, mapOf("location" to "/x")) })
        assertEquals(CalendarFetch.Result.Failed("too_many_redirects"), CalendarFetch.fetch("https://cal.example/a.ics", null, null, loop.transport))
        assertEquals(6, loop.asked.size)
    }

    @Test
    fun aRelativeRedirectKeepsTheCredentials() {
        val h = Host(Answer(302, mapOf("location" to "b.ics")), Answer(200, body = ics))
        CalendarFetch.fetch("https://me:pw@cal.example/x/a.ics", null, null, h.transport)
        assertEquals("https://cal.example/x/b.ics", h.asked[1].url)
        assertEquals(h.asked[0].header("authorization"), h.asked[1].header("authorization"))
    }

    @Test
    fun aRedirectElsewhereThanHttpOrNowhereIsTheHostsError() {
        for (headers in listOf(emptyMap(), mapOf("location" to "ftp://cal.example/a.ics"))) {
            val h = Host(Answer(302, headers))
            assertEquals(CalendarFetch.Result.Failed("upstream", 302), CalendarFetch.fetch("https://cal.example/a.ics", null, null, h.transport))
        }
    }

    @Test
    fun passesTheHostsRefusalsOnWithTheirStatus() {
        for (status in listOf(404, 403, 429, 500)) {
            val h = Host(Answer(status))
            assertEquals(CalendarFetch.Result.Failed("upstream", status), CalendarFetch.fetch("https://cal.example/a.ics", null, null, h.transport))
        }
    }

    @Test
    fun aTransportsFailuresAsTheirCodesAnythingElseAsUnreachable() {
        for ((thrown, code) in listOf(CalendarFetch.Failure("timeout") to "timeout", CalendarFetch.Failure("too_large") to "too_large", IllegalStateException("x") to "unreachable")) {
            val t = CalendarFetch.Transport { _, _, _ -> throw thrown }
            assertEquals(CalendarFetch.Result.Failed(code), CalendarFetch.fetch("https://cal.example/a.ics", null, null, t))
        }
    }

    @Test
    fun timesOutOverAllRedirectsNotPerRequest() {
        var now = 0L
        var calls = 0
        val slow = CalendarFetch.Transport { _, _, _ ->
            calls++
            now += 30
            object : CalendarFetch.Hop {
                override val status = 302
                override fun header(name: String) = if (name == "location") "/x" else null
                override fun body() = ByteArray(0)
            }
        }
        assertEquals(CalendarFetch.Result.Failed("timeout"), CalendarFetch.fetch("https://cal.example/a.ics", null, null, slow, timeoutMs = 50, clock = { now }))
        assertEquals(2, calls)
    }

    @Test
    fun readsUtf8AsTheWebDoes() {
        // A BOM dropped, a broken byte as U+FFFD.
        val bytes = byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte(), 'a'.code.toByte(), 0xFF.toByte())
        assertArrayEquals("a\uFFFD".toByteArray(), CalendarFetch.utf8(bytes))
    }

    // ---- The platform's HTTP, against a local server (a few lines of HTTP/1.1 on a socket) ----

    /** What a handler answers: its status, headers and body, written in [chunks] [pauseMs] apart. */
    private class Reply(val status: Int, val headers: Map<String, String> = emptyMap(), val body: ByteArray = ByteArray(0), val chunks: Int = 1, val pauseMs: Long = 0, val sized: Boolean = true)

    private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val base = "http://127.0.0.1:${socket.localPort}"
    private val routes = mutableMapOf<String, (Map<String, String>) -> Reply>()

    /** The headers of each request, lower case. */
    private val seen = java.util.Collections.synchronizedList(mutableListOf<Map<String, String>>())

    private val serving = Thread {
        while (!socket.isClosed) {
            val s = runCatching { socket.accept() }.getOrNull() ?: break
            Thread { answer(s) }.apply { isDaemon = true }.start()
        }
    }.apply {
        isDaemon = true
        start()
    }

    private fun answer(s: Socket) = s.use<Socket, Unit> {
        val input = BufferedReader(InputStreamReader(s.getInputStream(), Charsets.ISO_8859_1))
        val path = input.readLine()?.split(' ')?.getOrNull(1) ?: return@use
        val headers = generateSequence { input.readLine()?.takeIf { it.isNotEmpty() } }
            .associate { it.substringBefore(':').trim().lowercase() to it.substringAfter(':').trim() }
        seen += headers
        val reply = routes[path]?.invoke(headers) ?: Reply(404)
        val out = s.getOutputStream()
        val head = buildString {
            append("HTTP/1.1 ${reply.status} X\r\nConnection: close\r\n")
            // Unsized: the body runs to the connection's end.
            if (reply.sized) append("Content-Length: ${reply.body.size}\r\n")
            reply.headers.forEach { (k, v) -> append("$k: $v\r\n") }
            append("\r\n")
        }
        runCatching {
            out.write(head.toByteArray(Charsets.ISO_8859_1))
            val size = (reply.body.size + reply.chunks - 1) / reply.chunks
            for (i in 0 until reply.chunks) {
                val from = i * size
                if (from >= reply.body.size) break
                out.write(reply.body, from, minOf(size, reply.body.size - from))
                out.flush()
                if (reply.pauseMs > 0) Thread.sleep(reply.pauseMs)
            }
        }
        Unit
    }

    @After
    fun stop() {
        socket.close()
        serving.join(1_000)
    }

    @Test
    fun overHttpA304AGzippedFileAndTheValidators() {
        routes["/a.ics"] = { h ->
            if (h["if-none-match"] == "\"v1\"") {
                Reply(304)
            } else {
                val zipped = ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(ics.toByteArray()) } }.toByteArray()
                Reply(200, mapOf("ETag" to "\"v1\"", "Content-Encoding" to "gzip"), zipped)
            }
        }
        val first = CalendarFetch.fetch("$base/a.ics", null, null) as CalendarFetch.Result.Fetched
        assertEquals(ics, String(first.body))
        assertEquals("\"v1\"", first.etag)
        val again = CalendarFetch.fetch("$base/a.ics", "\"v1\"", null) as CalendarFetch.Result.Fetched
        assertEquals(304, again.status)
        assertEquals("\"v1\"", seen[1]["if-none-match"])
        assertTrue(seen[0]["accept-encoding"]!!.contains("gzip"))
    }

    @Test
    fun overHttpRedirectsCredentialsAndTheirLimit() {
        routes["/loop"] = { Reply(302, mapOf("Location" to "/loop")) }
        routes["/from"] = { Reply(301, mapOf("Location" to "/to")) }
        routes["/to"] = { Reply(200, body = ics.toByteArray()) }
        assertEquals(CalendarFetch.Result.Failed("too_many_redirects"), CalendarFetch.fetch("$base/loop", null, null))
        assertEquals(6, seen.size)
        seen.clear()
        val got = CalendarFetch.fetch("http://me:pw@127.0.0.1:${socket.localPort}/from", null, null) as CalendarFetch.Result.Fetched
        assertEquals(ics, String(got.body))
        assertEquals(listOf("Basic bWU6cHc=", "Basic bWU6cHc="), seen.map { it["authorization"] })
    }

    @Test
    fun overHttpTooLargeTheHostsErrorAndNobodyThere() {
        routes["/big"] = { Reply(200, body = ByteArray(CalendarFetch.MAX_BYTES + 1) { 'x'.code.toByte() }) }
        routes["/unsized"] = { Reply(200, body = ByteArray(CalendarFetch.MAX_BYTES + 1) { 'x'.code.toByte() }, chunks = 20, sized = false) }
        routes["/gone"] = { Reply(404) }
        // Said up front, and found while reading
        assertEquals(CalendarFetch.Result.Failed("too_large"), CalendarFetch.fetch("$base/big", null, null))
        assertEquals(CalendarFetch.Result.Failed("too_large"), CalendarFetch.fetch("$base/unsized", null, null))
        assertEquals(CalendarFetch.Result.Failed("upstream", 404), CalendarFetch.fetch("$base/gone", null, null))
        val closed = ServerSocket(0).use { it.localPort }
        assertEquals(CalendarFetch.Result.Failed("unreachable"), CalendarFetch.fetch("http://127.0.0.1:$closed/a.ics", null, null))
    }

    @Test
    fun overHttpATrickleStopsAtTheDeadline() {
        routes["/slow"] = { Reply(200, body = ByteArray(50) { 'x'.code.toByte() }, chunks = 50, pauseMs = 20) }
        assertEquals(CalendarFetch.Result.Failed("timeout"), CalendarFetch.fetch("$base/slow", null, null, timeoutMs = 300))
    }
}


/** What the driver answers the core (`Answer::Fetched`, `Answer::FetchFailed`), as crates/ensydo-core/tests/screens_calendars.rs reads them. */
// @feature:calendars.events-in-today
@RunWith(RobolectricTestRunner::class)
class CalendarAnswerTest {
    @Test
    fun theAnswersShapes() {
        val (json, bytes) = CalendarFetch.answer(CalendarFetch.Result.Fetched(200, "\"v1\"", null, "ics".toByteArray()))
        val o = JSONObject(json)
        assertEquals("fetched", o.getString("answer"))
        assertEquals(200, o.getInt("status"))
        assertEquals("\"v1\"", o.getString("etag"))
        assertTrue(o.isNull("lastModified"))
        assertEquals("[0,3]", o.getJSONObject("body").getJSONArray("\$bytes").toString())
        assertEquals("ics", String(bytes))
        val failed = JSONObject(CalendarFetch.answer(CalendarFetch.Result.Failed("upstream", 404)).first)
        assertEquals("fetchFailed", failed.getString("answer"))
        assertEquals("upstream", failed.getString("error"))
        assertEquals(404, failed.getInt("upstreamStatus"))
        assertTrue(JSONObject(CalendarFetch.answer(CalendarFetch.Result.Failed("timeout")).first).isNull("upstreamStatus"))
    }
}
