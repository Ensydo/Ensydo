package com.ensydo.nativeapp

import java.io.ByteArrayInputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URL
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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

    /** An answer made up for a test: [code], a Location, an HTML body; what it was asked is kept. */
    private class Answer(url: URL, val code: Int, val location: String? = null, val body: String = "") : HttpURLConnection(url) {
        val headers = mutableMapOf<String, String>()
        override fun setRequestProperty(key: String, value: String) { headers[key] = value }
        override fun connect() {}
        override fun disconnect() {}
        override fun usingProxy() = false
        override fun getResponseCode() = code
        override fun getHeaderField(name: String?): String? = if (name == "Location") location else null
        override fun getContentType() = "text/html; charset=utf-8"
        override fun getInputStream(): InputStream = ByteArrayInputStream(body.toByteArray())
    }

    private fun ip(s: String) = InetAddress.getByName(s)

    /** Hosts as a stand-in DNS: `public.test` on the internet, `lan.test` at home. */
    private val dns = { host: String ->
        when (host) {
            "public.test", "other.test" -> arrayOf(ip("93.184.216.34"))
            "lan.test" -> arrayOf(ip("192.168.7.25"))
            "mixed.test" -> arrayOf(ip("93.184.216.34"), ip("10.0.0.1"))
            else -> throw java.net.UnknownHostException(host)
        }
    }

    // @feature:tasks.link-titles
    @Test
    fun onlyAddressesOnTheInternetAreRead() {
        for (a in listOf("127.0.0.1", "0.0.0.0", "10.1.2.3", "172.16.0.1", "192.168.7.25", "169.254.169.254", "100.64.0.1", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fd00::1", "::ffff:192.168.7.25")) {
            assertFalse(a, LinkTitles.isPublic(ip(a)))
        }
        for (a in listOf("93.184.216.34", "1.1.1.1", "2606:4700::1111", "::ffff:93.184.216.34")) {
            assertTrue(a, LinkTitles.isPublic(ip(a)))
        }
        assertFalse(LinkTitles.allowed(URL("http://lan.test/"), dns))
        assertFalse(LinkTitles.allowed(URL("http://mixed.test/"), dns))
        assertFalse(LinkTitles.allowed(URL("http://127.0.0.1:8080/"), dns))
        assertFalse(LinkTitles.allowed(URL("ftp://public.test/"), dns))
        assertTrue(LinkTitles.allowed(URL("https://public.test/a"), dns))
    }

    // @feature:tasks.link-titles
    @Test
    fun aPageOnTheLocalNetworkIsNeverAsked() {
        val asked = mutableListOf<String>()
        val page = LinkTitles.page("http://lan.test/router", dns) { asked += it.toString(); Answer(it, 200, body = "<title>Router</title>") }
        assertNull(page)
        assertEquals(emptyList<String>(), asked)
    }

    // @feature:tasks.link-titles
    @Test
    fun redirectsAreFollowedOnlyToTheInternet() {
        val asked = mutableListOf<Answer>()
        val pages = mapOf(
            "https://public.test/a" to { u: URL -> Answer(u, 301, location = "https://other.test/b") },
            "https://other.test/b" to { u: URL -> Answer(u, 200, body = "<title>B</title>") },
            "https://public.test/home" to { u: URL -> Answer(u, 302, location = "http://lan.test/admin") },
            "https://public.test/loop" to { u: URL -> Answer(u, 302, location = "/loop") },
        )
        val open = { u: URL -> pages.getValue(u.toString())(u).also { asked += it } }
        assertEquals("<title>B</title>", LinkTitles.page("https://public.test/a", dns, open))
        // Neutral: the app's name, nothing about the phone.
        assertEquals(listOf("Ensydo", "Ensydo"), asked.map { it.headers["User-Agent"] })
        assertFalse(asked.any { it.instanceFollowRedirects })
        asked.clear()
        // A redirect into the local network stops there: its page is never asked.
        assertNull(LinkTitles.page("https://public.test/home", dns, open))
        assertEquals(listOf("https://public.test/home"), asked.map { it.url.toString() })
        asked.clear()
        // A redirect loop ends after a few hops.
        assertNull(LinkTitles.page("https://public.test/loop", dns, open))
        assertTrue(asked.size in 2..6)
    }

    // @feature:tasks.link-titles
    @Test
    fun aSlowPageIsGivenUpOn() = runBlocking {
        val titles = LinkTitles(on = { true }, fetch = { Thread.sleep(10_000); "<title>Late</title>" }, title = { "Late" }, totalMs = 200)
        val started = System.nanoTime()
        assertEquals(emptyMap<String, String>(), titles.titles(listOf("https://public.test/slow")))
        assertTrue((System.nanoTime() - started) / 1_000_000 < 5_000)
    }
}
