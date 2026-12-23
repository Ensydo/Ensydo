package com.ensydo.nativeapp

import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.URL
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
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
    /** The whole read of one page at most, its redirects included (ms). */
    private val totalMs: Long = TOTAL_MS,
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
        // At most [totalMs] for the whole read, its redirects included.
        val html = withTimeoutOrNull(totalMs) { runInterruptible(Dispatchers.IO) { runCatching { fetch(url) }.getOrNull() } }
        // Offline or unreachable: asked again the next time it's typed.
        if (html == null) synchronized(known) { known.remove(url) }
        val found = html?.let { withContext(Dispatchers.Default) { title(it) } }
        mine.complete(found)
        return found
    }

    companion object {
        /** A page read at most this far (the web's NATIVE_MAX_CHARS). */
        private const val MAX_BYTES = 1024 * 1024

        /** The whole read of a page, its redirects included. */
        const val TOTAL_MS = 15_000L

        /** Redirects followed at most. */
        private const val MAX_HOPS = 5

        /** Who reads the page, as the site sees it: the app's name only (no device, no version). */
        const val USER_AGENT = "Ensydo"

        /**
         * An address on the internet: not this phone (loopback, any), the network it's on (private,
         * link-local, IPv6's unique local, the carrier's shared 100.64/10) or a multicast group. A
         * link typed into a task never makes the phone read a page on the local network.
         */
        fun isPublic(address: InetAddress): Boolean {
            if (address.isLoopbackAddress || address.isAnyLocalAddress || address.isLinkLocalAddress ||
                address.isSiteLocalAddress || address.isMulticastAddress
            ) return false
            val b = address.address
            return when (address) {
                is Inet4Address -> {
                    val first = b[0].toInt() and 0xff
                    val second = b[1].toInt() and 0xff
                    // 0/8 ("this network"), 100.64/10 (shared), 192.0.0/24, and 240/4 (reserved, broadcast).
                    !(first == 0 || (first == 100 && second in 64..127) || (first == 192 && second == 0 && b[2].toInt() == 0) || first >= 240)
                }
                is Inet6Address -> {
                    val first = b[0].toInt() and 0xff
                    // fc00::/7 (unique local); an IPv4-mapped address as its IPv4 one.
                    if (first and 0xfe == 0xfc) return false
                    val mapped = (0 until 10).all { b[it].toInt() == 0 } && (b[10].toInt() and 0xff) == 0xff && (b[11].toInt() and 0xff) == 0xff
                    !mapped || isPublic(InetAddress.getByAddress(b.copyOfRange(12, 16)))
                }
                else -> false
            }
        }

        /** [url] can be read: http or https, to a host all of whose addresses are public ([isPublic]). */
        fun allowed(url: URL, resolve: (String) -> Array<InetAddress>): Boolean {
            if (url.protocol != "http" && url.protocol != "https") return false
            val host = url.host?.takeIf { it.isNotEmpty() } ?: return false
            val addresses = runCatching { resolve(host) }.getOrNull() ?: return false
            return addresses.isNotEmpty() && addresses.all(::isPublic)
        }

        /**
         * The page at [url] over the phone's own HTTP: an HTML answer of 200 only, 8 s to connect and
         * to read. Redirects are followed here, each hop's host checked ([allowed]) before it's asked.
         */
        fun page(
            url: String,
            resolve: (String) -> Array<InetAddress> = InetAddress::getAllByName,
            open: (URL) -> HttpURLConnection? = { it.openConnection() as? HttpURLConnection },
        ): String? {
            var at = URL(url)
            repeat(MAX_HOPS + 1) {
                if (!allowed(at, resolve)) return null
                val conn = open(at) ?: return null
                try {
                    conn.instanceFollowRedirects = false
                    conn.connectTimeout = 8_000
                    conn.readTimeout = 8_000
                    conn.setRequestProperty("User-Agent", USER_AGENT)
                    conn.setRequestProperty("Accept", "text/html, application/xhtml+xml;q=0.9, */*;q=0.1")
                    val code = conn.responseCode
                    if (code in 300..399) {
                        val next = conn.getHeaderField("Location") ?: return null
                        at = runCatching { URL(at, next) }.getOrNull() ?: return null
                        return@repeat
                    }
                    if (code != 200) return null
                    return read(conn)
                } finally {
                    conn.disconnect()
                }
            }
            return null
        }

        /** The answer's HTML, its first [MAX_BYTES]; null when it isn't HTML. */
        private fun read(conn: HttpURLConnection): String? {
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
            return String(out.toByteArray(), runCatching { charset?.let { charset(it) } }.getOrNull() ?: Charsets.UTF_8)
        }
    }
}
