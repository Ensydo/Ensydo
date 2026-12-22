package com.ensydo.nativeapp

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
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
        val titles = LinkTitles(fetch = { url -> synchronized(asked) { asked += url }; pages[url] }, title = read)
        val urls = listOf("https://example.com/docs", "https://example.com/untitled", "https://offline.org")
        assertEquals(mapOf("https://example.com/docs" to "The docs & more"), titles.titles(urls))
        // Again: what was read isn't read again; what couldn't be (offline) is asked again.
        titles.titles(urls)
        assertEquals(
            listOf("https://example.com/docs", "https://example.com/untitled", "https://offline.org", "https://offline.org"),
            asked.sorted(),
        )
    }
}
