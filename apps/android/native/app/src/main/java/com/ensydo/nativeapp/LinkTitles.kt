package com.ensydo.nativeapp

import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import com.ensydo.nativeapp.core.rust
import uniffi.ensydo_core_uniffi.pageTitle

/**
 * Links typed into a new task get their page's title (u16iJLeB, the web's link-titles.ts): the
 * app reads each page itself, on the phone, as the web's Android app does (no server: nobody else
 * sees the link, and it works without an account). Which links, and the page's title in its HTML,
 * are the core's (`links_to_title`, `page_title`); putting the titles in is its `add`
 * `linkTitles` event. Neither links nor titles are logged. Reading a page tells that website the
 * link: Settings › Privacy's Titles for links switches it off on this phone (on by default,
 * [LinkTitlesStore]): [on].
 */
class LinkTitles(
    /** Titles for links is on on this phone ([LinkTitlesStore]); off, no page is read. */
    private val on: () -> Boolean = { false },
    /** A page's HTML (its first megabyte), or null: not a page, not found, offline. Blocking. */
    private val fetch: (String) -> String? = ::page,
    /** The page's title in its HTML (the core's). */
    private val title: (String) -> String? = { rust { pageTitle(it) } },
) {
    /** Titles found this session, by address (null: none), so a link typed twice is read once. */
    private val known = LinkedHashMap<String, Deferred<String?>>()

    /** The titles of [urls] that have one. */
    suspend fun titles(urls: List<String>): Map<String, String> = coroutineScope {
        if (!on()) return@coroutineScope emptyMap()
        urls.map { url -> async { url to of(url) } }.awaitAll()
            .mapNotNull { (url, t) -> t?.let { url to it } }
            .toMap()
    }

    private suspend fun of(url: String): String? {
        val mine = CompletableDeferred<String?>()
        val had = synchronized(known) {
            known[url] ?: run {
                known[url] = mine
                if (known.size > 200) known.remove(known.keys.first())
                null
            }
        }
        if (had != null) return had.await()
        val html = withContext(Dispatchers.IO) { runCatching { fetch(url) }.getOrNull() }
        // Offline or unreachable: asked again the next time it's typed.
        if (html == null) synchronized(known) { known.remove(url) }
        val found = html?.let { withContext(Dispatchers.Default) { title(it) } }
        mine.complete(found)
        return found
    }

    companion object {
        /** A page read at most this far (the web's NATIVE_MAX_CHARS). */
        private const val MAX_BYTES = 1024 * 1024

        /** The page at [url] over the phone's own HTTP: an HTML answer of 200 only, 8 s to connect and to read. */
        fun page(url: String): String? {
            val conn = URL(url).openConnection() as? HttpURLConnection ?: return null
            return try {
                conn.connectTimeout = 8_000
                conn.readTimeout = 8_000
                conn.setRequestProperty("Accept", "text/html, application/xhtml+xml;q=0.9, */*;q=0.1")
                if (conn.responseCode != 200) return null
                val type = conn.contentType
                if (type != null && !type.contains("html", ignoreCase = true)) return null
                val out = ByteArrayOutputStream()
                conn.inputStream.use { input ->
                    val buf = ByteArray(16 * 1024)
                    while (out.size() < MAX_BYTES) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, minOf(n, MAX_BYTES - out.size()))
                    }
                }
                val charset = Regex("charset=([\\w-]+)", RegexOption.IGNORE_CASE).find(type.orEmpty())?.groupValues?.get(1)
                String(out.toByteArray(), runCatching { charset?.let { charset(it) } }.getOrNull() ?: Charsets.UTF_8)
            } finally {
                conn.disconnect()
            }
        }
    }
}
