package com.ensydo.app

import java.io.ByteArrayInputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** Plain-http requests to a home computer (t0eCIQXR): private addresses only, replies read whole. */
class LanHttpTest {
    private fun ip(s: String) = InetAddress.getByName(s)

    @Test
    fun privateAddressesOnly() {
        for (a in listOf("127.0.0.1", "10.0.2.2", "172.16.5.4", "10.1.2.20", "169.254.1.1", "100.100.1.2", "fd12::1", "fe80::1", "::1")) {
            assertTrue(a, LanHttp.isPrivate(ip(a)))
        }
        for (a in listOf("8.8.8.8", "100.128.0.1", "172.32.0.1", "2001:4860::8888", "1.1.1.1")) {
            assertFalse(a, LanHttp.isPrivate(ip(a)))
        }
    }

    @Test
    fun refusesPublicAndHttps() {
        for (url in listOf("http://8.8.8.8:11434/v1/models", "https://10.1.2.2/v1/models")) {
            try {
                LanHttp.request(url, "GET", emptyMap(), null, 500, 500)
                fail(url)
            } catch (_: LanHttp.Refused) {
            }
        }
    }

    @Test
    fun readsContentLengthChunkedAndToTheEnd() {
        val cl = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 13\r\n\r\n{\"a\":\"ü€\"}"
        // (13 bytes: ü and € are 2 + 3)
        assertEquals("{\"a\":\"ü€\"}", LanHttp.read(ByteArrayInputStream(cl.toByteArray())).body)
        val chunked = "HTTP/1.1 404 Not Found\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n6;x=y\r\n world\r\n0\r\n\r\n"
        val r = LanHttp.read(ByteArrayInputStream(chunked.toByteArray()))
        assertEquals(404, r.status)
        assertEquals("hello world", r.body)
        val closed = "HTTP/1.0 200 OK\r\n\r\nall of it"
        assertEquals("all of it", LanHttp.read(ByteArrayInputStream(closed.toByteArray())).body)
    }

    @Test
    fun aReplyReadToItsEndIsCappedToo() {
        val head = "HTTP/1.0 200 OK\r\n\r\n".toByteArray()
        val endless = object : java.io.InputStream() {
            var i = 0
            override fun read(): Int = if (i < head.size) head[i++].toInt() else 'x'.code
        }
        try {
            LanHttp.read(endless)
            fail("read without end")
        } catch (e: java.io.IOException) {
            assertEquals("Reply too large", e.message)
        }
    }

    @Test
    fun refusesAMethodThatCouldWriteMoreThanItsLine() {
        try {
            LanHttp.request("http://127.0.0.1:9/", "GET / HTTP/1.1\r\nX: y\r\n", emptyMap(), null, 500, 500)
            fail("method")
        } catch (_: LanHttp.Refused) {
        }
    }

    @Test
    fun aNameSendsToItsPrivateAddressEvenWhenAPublicOneComesFirst() {
        val addresses = arrayOf(ip("2001:4860::8888"), ip("10.1.2.20"))
        assertEquals(ip("10.1.2.20"), LanHttp.privateOf(addresses))
        assertEquals(null, LanHttp.privateOf(arrayOf(ip("8.8.8.8"))))
    }

    @Test
    fun postsToALocalServer() {
        ServerSocket(0, 1, ip("127.0.0.1")).use { server ->
            var seen = ""
            val t = thread {
                server.accept().use { s ->
                    val input = s.getInputStream().bufferedReader()
                    val head = generateSequence { input.readLine() }.takeWhile { it.isNotEmpty() }.toList()
                    val length = head.first { it.startsWith("Content-Length:") }.substringAfter(':').trim().toInt()
                    val body = CharArray(length).also { input.read(it) }
                    seen = head.joinToString("\n") + "\n\n" + String(body)
                    s.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".toByteArray())
                }
            }
            val r = LanHttp.request(
                "http://127.0.0.1:${server.localPort}/v1/chat/completions",
                "POST",
                mapOf("content-type" to "application/json", "authorization" to "Bearer t", "x-bad" to "a\r\nInjected: 1"),
                "{\"q\":1}",
                1000,
                5000,
            )
            t.join()
            assertEquals(200, r.status)
            assertEquals("ok", r.body)
            assertTrue(seen, seen.startsWith("POST /v1/chat/completions HTTP/1.1"))
            assertTrue(seen, seen.contains("authorization: Bearer t"))
            assertFalse(seen, seen.contains("Injected"))
            assertTrue(seen, seen.endsWith("{\"q\":1}"))
        }
    }

    @Test
    fun scansAtMostTheSlash24AroundThePhone() {
        val own = ip("10.1.2.37") as Inet4Address
        val hosts = LanHttp.hosts(own, 24).map { it.hostAddress }
        assertEquals(253, hosts.size)
        assertEquals("10.1.2.1", hosts.first())
        assertEquals("10.1.2.254", hosts.last())
        assertFalse(hosts.contains("10.1.2.37"))
        // A /16 is scanned as the phone's /24 only; a /30 has its two hosts minus the phone
        assertEquals(253, LanHttp.hosts(own, 16).size)
        assertEquals(listOf("10.1.2.38"), LanHttp.hosts(ip("10.1.2.37") as Inet4Address, 30).map { it.hostAddress }.filter { it != "10.1.2.37" })
    }
}
