package com.ensydo.nativeapp

import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.After
import org.junit.Assume.assumeTrue
import org.junit.Test
import uniffi.ensydo_core_uniffi.linksToTitle

/** Links typed into a new task: the core names them, the phone reads their pages, the core finds the titles. */
class LinkTitlesTest {
    // @feature:tasks.link-titles
    @Test
    fun theCoreNamesTheLinksStillWrittenAsTheirAddressButNotTheServersTasks() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)
        val text = "Read https://example.com/docs and [mine](https://m.org)\nSee https://app.ensydo.com/t/Ab12Cd34 <https://b.org>"
        assertEquals(listOf("https://example.com/docs", "https://b.org"), linksToTitle(text, "https://app.ensydo.com"))
    }

    // @feature:tasks.link-titles
    @Test
    fun readsEachPageOnceAndKeepsOnlyTitles() = runBlocking {
        val asked = mutableListOf<String>()
        val pages = mapOf(
            "https://example.com/docs" to "<html><head><title>The docs &amp; more</title></head></html>",
            "https://example.com/untitled" to "<html><body>No title</body></html>",
        )
        // The page's title as the core reads it (`page_title`), stood in for.
        val read = { html: String -> Regex("<title>(.*)</title>").find(html)?.groupValues?.get(1)?.replace("&amp;", "&") }
        val titles = LinkTitles(on = { true }, fetch = { url -> synchronized(asked) { asked += url }; pages[url] }, title = read)
        val urls = listOf("https://example.com/docs", "https://example.com/untitled", "https://offline.org")
        assertEquals(mapOf("https://example.com/docs" to "The docs & more"), titles.titles(urls))
        // Again: what was read isn't read again; what couldn't be (offline) is asked again.
        titles.titles(urls)
        assertEquals(
            listOf("https://example.com/docs", "https://example.com/untitled", "https://offline.org", "https://offline.org"),
            asked.sorted(),
        )
    }

    // @feature:tasks.link-titles
    @Test
    fun noPageIsReadWhileTitlesForLinksIsOff() = runBlocking {
        val asked = mutableListOf<String>()
        var on = false
        val titles = LinkTitles(on = { on }, fetch = { url -> synchronized(asked) { asked += url }; "<title>T</title>" }, title = { "T" })
        // Switched off: nothing is read, nothing is titled.
        assertEquals(emptyMap<String, String>(), titles.titles(listOf("https://example.com/a")))
        assertEquals(emptyList<String>(), asked)
        // A LinkTitles made without the setting reads nothing either (the app passes LinkTitlesStore's).
        assertEquals(emptyMap<String, String>(), LinkTitles(fetch = { error("read while off") }, title = { "T" }).titles(listOf("https://example.com/a")))
        on = true
        assertEquals(mapOf("https://example.com/a" to "T"), titles.titles(listOf("https://example.com/a")))
        assertEquals(listOf("https://example.com/a"), asked)
    }

    // @feature:tasks.link-titles
    @Test
    fun aPageReadWhileTitlesForLinksWasTurnedOffIsNotUsed() = runBlocking {
        var on = true
        var titled = 0
        val titles = LinkTitles(on = { on }, fetch = { on = false; "<title>T</title>" }, title = { titled++; "T" })
        assertEquals(emptyMap<String, String>(), titles.titles(listOf("https://example.com/a")))
        assertEquals(0, titled)
    }

    // @feature:tasks.link-titles
    @Test
    fun aSlowPageIsGivenUpOn() = runBlocking {
        val titles = LinkTitles(on = { true }, fetch = { delay(10_000); "<title>Late</title>" }, title = { "Late" }, totalMs = 200)
        val started = System.nanoTime()
        assertEquals(emptyMap<String, String>(), titles.titles(listOf("https://public.test/slow")))
        assertTrue((System.nanoTime() - started) / 1_000_000 < 5_000)
    }

    private fun ip(s: String) = InetAddress.getByName(s)

    // @feature:tasks.link-titles
    @Test
    fun onlyAddressesOnTheInternetAreRead() {
        val local = listOf(
            "127.0.0.1", "0.0.0.0", "10.1.2.3", "172.16.0.1", "192.168.7.25", "169.254.169.254", "100.64.0.1", "224.0.0.1",
            "255.255.255.255", "198.18.0.1", "198.19.255.255", "::1", "::", "fe80::1", "fd00::1", "::ffff:192.168.7.25",
            // IPv4 inside IPv6: compatible, NAT64, 6to4.
            "::7f00:1", "::c0a8:719", "64:ff9b::c0a8:719", "64:ff9b::7f00:1", "64:ff9b:1::5db8:d822", "2002:c0a8:719::1", "2002:a9fe:a9fe::",
        )
        for (a in local) assertFalse(a, LinkTitles.isPublic(ip(a)))
        for (a in listOf("93.184.216.34", "1.1.1.1", "198.20.0.1", "2606:4700::1111", "::ffff:93.184.216.34", "64:ff9b::5db8:d822", "2002:5db8:d822::1")) {
            assertTrue(a, LinkTitles.isPublic(ip(a)))
        }
        // Names only a local network answers aren't even looked up.
        for (u in listOf("http://router/", "http://localhost/", "http://printer.local/", "http://nas.lan./", "http://x.home.arpa/", "http://db.internal/", "ftp://public.test/")) {
            assertFalse(u, LinkTitles.hop(u.toHttpUrlOrNullSafe() ?: continue))
        }
        for (u in listOf("https://example.com/a", "http://93.184.216.34/", "http://[2606:4700::1111]/", "https://internal.example.com/")) {
            assertTrue(u, LinkTitles.hop(u.toHttpUrl()))
        }
    }

    private fun String.toHttpUrlOrNullSafe() = runCatching { toHttpUrl() }.getOrNull()

    // A small HTTP server on a loopback address, standing in for a site: what it was asked is kept.
    private class Site(address: String, val answer: Site.(path: String, socket: Socket) -> Unit) {
        val server = ServerSocket().apply { bind(InetSocketAddress(address, 0)) }
        val port get() = server.localPort
        val connections = AtomicInteger()
        val asked = java.util.Collections.synchronizedList(mutableListOf<Pair<String, Map<String, String>>>())
        val closed = CountDownLatch(1)

        init {
            Thread {
                while (!server.isClosed) {
                    val socket = runCatching { server.accept() }.getOrNull() ?: break
                    connections.incrementAndGet()
                    Thread { socket.use { serve(it) } }.apply { isDaemon = true }.start()
                }
            }.apply { isDaemon = true }.start()
        }

        private fun serve(socket: Socket) {
            val input = socket.getInputStream().bufferedReader()
            val line = input.readLine() ?: return
            val headers = generateSequence { input.readLine()?.takeIf { it.isNotEmpty() } }
                .associate { it.substringBefore(':').lowercase() to it.substringAfter(':').trim() }
            val path = line.split(' ')[1]
            asked += path to headers
            answer(path, socket)
        }

        fun send(socket: Socket, status: String, headers: String = "", body: String = "") {
            val bytes = body.toByteArray()
            socket.getOutputStream().write(
                ("HTTP/1.1 $status\r\n${headers}Content-Type: text/html; charset=utf-8\r\nContent-Length: ${bytes.size}\r\n" +
                    "Connection: close\r\n\r\n").toByteArray() + bytes,
            )
            socket.getOutputStream().flush()
        }

        /** Sends a page a byte at a time until the reader hangs up; [closed] then. */
        fun trickle(socket: Socket) {
            val out = socket.getOutputStream()
            try {
                out.write("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 100000\r\n\r\n<title>".toByteArray())
                repeat(1000) { out.write('x'.code); out.flush(); Thread.sleep(50) }
            } catch (_: IOException) {
                closed.countDown()
            }
        }

        fun close() = server.close()
    }

    private val sites = mutableListOf<Site>()

    private fun site(address: String, answer: Site.(String, Socket) -> Unit) = Site(address, answer).also { sites += it }

    @After
    fun closeSites() = sites.forEach { it.close() }

    /** A second loopback address standing in for the local network (any 127/8 address is this host on Linux). */
    private fun lan(answer: Site.(String, Socket) -> Unit = { _, s -> send(s, "200 OK", body = "<title>Router</title>") }): Site {
        val site = runCatching { site("127.0.0.2", answer) }.getOrNull()
        assumeTrue("127.0.0.2 is this host", site != null)
        return site!!
    }

    /** In these tests 127.0.0.1 stands for the internet and every other address for the local network. */
    private val internet = { a: InetAddress -> a.hostAddress == "127.0.0.1" }

    // @feature:tasks.link-titles
    @Test
    fun aPageIsReadOnlyFromTheAddressItsNameWasCheckedAt() = runBlocking {
        val lan = lan()
        val web = site("127.0.0.1") { _, s -> send(s, "200 OK", body = "<title>Web</title>") }
        // DNS rebinding: the name is public when it's checked, and the local network the next time.
        val lookups = AtomicInteger()
        val rebinding = { _: String -> arrayOf(ip(if (lookups.getAndIncrement() == 0) "127.0.0.1" else "127.0.0.2")) }
        val pages = LinkTitles.Pages(rebinding, internet)
        assertEquals("<title>Web</title>", withContext(Dispatchers.IO) { pages.page("http://site.test:${web.port}/") })
        assertEquals(1, lookups.get())
        // A redirect to a name on the local network: refused before connecting.
        val hops = site("127.0.0.1") { _, s -> send(s, "302 Found", "Location: http://other.test:${lan.port}/admin\r\n") }
        val dns = { h: String -> arrayOf(ip(if (h == "site.test") "127.0.0.1" else "127.0.0.2")) }
        assertNull(runCatching { withContext(Dispatchers.IO) { LinkTitles.Pages(dns, internet).page("http://site.test:${hops.port}/") } }.getOrNull())
        assertEquals(1, hops.asked.size)
        assertEquals(0, lan.connections.get())
    }

    // @feature:tasks.link-titles
    @Test
    fun anAddressInTheLinkItselfIsCheckedWhereItIsConnectedTo() = runBlocking {
        val lan = lan()
        val pages = LinkTitles.Pages({ error("not looked up") }, internet)
        assertNull(runCatching { withContext(Dispatchers.IO) { pages.page("http://127.0.0.2:${lan.port}/") } }.getOrNull())
        val hops = site("127.0.0.1") { _, s -> send(s, "301 Moved", "Location: http://127.0.0.2:${lan.port}/admin\r\n") }
        assertNull(runCatching { withContext(Dispatchers.IO) { pages.page("http://127.0.0.1:${hops.port}/") } }.getOrNull())
        assertEquals(1, hops.asked.size)
        // The sockets themselves refuse it, whatever asked for it.
        assertTrue(runCatching { LinkTitles.PublicSockets(internet).createSocket().connect(InetSocketAddress("127.0.0.2", lan.port)) }.isFailure)
        assertEquals(0, lan.connections.get())
    }

    // @feature:tasks.link-titles
    @Test
    fun redirectsAreFollowedAsEnsydoWithoutCookiesAndNeverToTheLocalNetwork() = runBlocking {
        val looked = mutableListOf<String>()
        val dns = { h: String -> synchronized(looked) { looked += h }; arrayOf(ip("127.0.0.1")) }
        lateinit var web: Site
        web = site("127.0.0.1") { path, s ->
            when (path) {
                "/a" -> send(s, "301 Moved", "Location: http://other.test:${web.port}/b\r\nSet-Cookie: id=1\r\n")
                "/b" -> send(s, "200 OK", body = "<title>B</title>")
                "/home" -> send(s, "302 Found", "Location: http://router.lan/admin\r\n")
                else -> send(s, "302 Found", "Location: /loop")
            }
        }
        val pages = LinkTitles.Pages(dns, internet)
        suspend fun page(url: String) = runCatching { withContext(Dispatchers.IO) { pages.page(url) } }.getOrNull()
        assertEquals("<title>B</title>", page("http://public.test:${web.port}/a"))
        // Neutral: the app's name, nothing about the phone; no cookie sent back, no referrer.
        assertEquals(listOf("Ensydo", "Ensydo"), web.asked.map { it.second["user-agent"] })
        assertTrue(web.asked.none { "cookie" in it.second || "referer" in it.second || "authorization" in it.second })
        web.asked.clear()
        // A redirect to a local name stops there: the name isn't even looked up.
        assertNull(page("http://public.test:${web.port}/home"))
        assertFalse("router.lan" in looked)
        web.asked.clear()
        // A redirect loop ends after a few hops.
        assertNull(page("http://public.test:${web.port}/loop"))
        assertTrue(web.asked.size in 2..6)
        // https is never followed by http.
        assertNull(LinkTitles.Pages.next("https://example.com/a".toHttpUrl(), "http://example.com/b"))
        assertEquals("https://example.com/b", LinkTitles.Pages.next("http://example.com/a".toHttpUrl(), "https://example.com/b").toString())
        assertEquals("https://example.com/c", LinkTitles.Pages.next("https://example.com/a".toHttpUrl(), "/c").toString())
    }

    // @feature:tasks.link-titles
    @Test
    fun noFurtherPageIsAskedOnceTitlesForLinksIsOff() = runBlocking {
        val on = java.util.concurrent.atomic.AtomicBoolean(true)
        lateinit var web: Site
        web = site("127.0.0.1") { _, s -> on.set(false); send(s, "302 Found", "Location: http://127.0.0.1:${web.port}/next\r\n") }
        assertNull(withContext(Dispatchers.IO) { LinkTitles.Pages({ arrayOf(ip("127.0.0.1")) }, internet).page("http://127.0.0.1:${web.port}/", { on.get() }) })
        assertEquals(listOf("/"), web.asked.map { it.first })
    }

    // @feature:tasks.link-titles
    @Test
    fun aSlowPageIsCutOffAtTheSocket() = runBlocking {
        val web = site("127.0.0.1") { _, s -> trickle(s) }
        val pages = LinkTitles.Pages({ arrayOf(ip("127.0.0.1")) }, internet)
        val started = System.nanoTime()
        // Its own limit, without a coroutine timeout around it.
        assertTrue(runCatching { withContext(Dispatchers.IO) { pages.page("http://127.0.0.1:${web.port}/", totalMs = 500) } }.isFailure)
        assertTrue((System.nanoTime() - started) / 1_000_000 < 4_000)
        assertTrue("the connection is closed", web.closed.await(3, TimeUnit.SECONDS))
    }

    // @feature:tasks.link-titles
    @Test
    fun aPageThatBreaksTheReaderIsAFailureNotACrash() = runBlocking {
        val web = site("127.0.0.1") { _, s ->
            s.getOutputStream().write(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: -5\r\nConnection: close\r\n\r\n<title>x</title>".toByteArray(),
            )
            s.getOutputStream().flush()
        }
        val uncaught = java.util.Collections.synchronizedList(mutableListOf<Throwable>())
        val before = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { _, e -> uncaught += e }
        try {
            val pages = LinkTitles.Pages({ arrayOf(ip("127.0.0.1")) }, internet)
            val read = withTimeoutOrNull(5_000) { runCatching { withContext(Dispatchers.IO) { pages.page("http://127.0.0.1:${web.port}/") } } }
            assertNotNull("page() came back", read)
            assertTrue(read!!.isFailure)
            // And LinkTitles takes it as no title.
            val titles = LinkTitles(on = { true }, fetch = { pages.page(it) }, title = { "x" })
            assertEquals(emptyMap<String, String>(), withTimeoutOrNull(5_000) { titles.titles(listOf("http://127.0.0.1:${web.port}/")) })
            assertEquals(emptyList<Throwable>(), uncaught.toList())
        } finally {
            Thread.setDefaultUncaughtExceptionHandler(before)
        }
    }

    // @feature:tasks.link-titles
    @Test
    fun aTaskFullOfLinksReadsAFewPagesAtATime() = runBlocking {
        val reading = AtomicInteger()
        val most = AtomicInteger()
        val asked = java.util.Collections.synchronizedList(mutableListOf<String>())
        val titles = LinkTitles(
            on = { true },
            fetch = { url ->
                asked += url
                most.accumulateAndGet(reading.incrementAndGet(), ::maxOf)
                delay(20)
                reading.decrementAndGet()
                "<title>T</title>"
            },
            title = { "T" },
        )
        val urls = (1..300).map { "https://example.com/$it" }
        val found = withContext(Dispatchers.Default) { titles.titles(urls + urls.first()) }
        // The first links of the task, each once; the rest stay as their address.
        assertEquals(urls.take(LinkTitles.MAX_LINKS).toSet(), found.keys)
        assertEquals(LinkTitles.MAX_LINKS, asked.size)
        assertTrue("at most ${LinkTitles.AT_ONCE} at once, was ${most.get()}", most.get() <= LinkTitles.AT_ONCE)
    }

    // @feature:tasks.link-titles
    @Test
    fun aReadIsStoppedWhenItsCoroutineIs() = runBlocking {
        val web = site("127.0.0.1") { _, s -> trickle(s) }
        val pages = LinkTitles.Pages({ arrayOf(ip("127.0.0.1")) }, internet)
        val read = async(Dispatchers.IO) { pages.page("http://127.0.0.1:${web.port}/") }
        while (web.asked.isEmpty()) delay(10)
        read.cancel()
        assertTrue("the connection is closed", web.closed.await(3, TimeUnit.SECONDS))
        assertNotNull(runCatching { read.await() }.exceptionOrNull())
    }
}
