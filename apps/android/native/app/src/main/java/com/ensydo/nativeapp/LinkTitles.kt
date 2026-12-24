package com.ensydo.nativeapp

import java.io.IOException
import java.net.ConnectException
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.net.SocketAddress
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import javax.net.SocketFactory
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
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
    /** The whole read of one page at most, its redirects included (ms). */
    private val totalMs: Long = TOTAL_MS,
    /** A page's HTML (its first megabyte), or null: not a page, not found, offline, switched off. */
    private val fetch: suspend (String) -> String? = { PAGES.page(it, on, totalMs) },
    /** The page's title in its HTML (the core's). */
    private val title: (String) -> String? = { rust { pageTitle(it) } },
) {
    /** Titles found this session, by address (null: none), so a link typed twice is read once. */
    private val known = LinkedHashMap<String, Deferred<String?>>()

    private val reading = Semaphore(AT_ONCE)

    /** The titles of [urls] that have one. */
    suspend fun titles(urls: List<String>): Map<String, String> = coroutineScope {
        if (!on()) return@coroutineScope emptyMap()
        // At most [MAX_LINKS] links of one task are read; the rest stay as their address.
        val found = urls.distinct().take(MAX_LINKS).map { url -> async { url to of(url) } }.awaitAll()
            .mapNotNull { (url, t) -> t?.let { url to it } }
            .toMap()
        // Switched off while the pages were read: none of it is used.
        if (on()) found else emptyMap()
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
        // At most [totalMs] for the whole read, its redirects included; the read itself is
        // cancelled (its socket closed) when that's up, and holds the same limit on its own.
        val read = try {
            // At most [AT_ONCE] pages at a time (each up to a megabyte), the wait not counted in [totalMs].
            reading.withPermit { withTimeoutOrNull(totalMs) { fetch(url) } }
        } catch (e: CancellationException) {
            synchronized(known) { known.remove(url) }
            mine.complete(null)
            throw e
        } catch (_: Exception) {
            null
        }
        // Switched off while it was read: the page isn't used.
        val html = read?.takeIf { on() }
        // Offline, unreachable or switched off: asked again the next time it's typed.
        if (html == null) synchronized(known) { known.remove(url) }
        val found = html?.let { withContext(Dispatchers.Default) { title(it) } }
        mine.complete(found)
        return found
    }

    /**
     * Reads pages from the internet only: every address a name resolves to must be public
     * ([PublicDns]), every socket connects only to a public address ([PublicSockets], so neither
     * a second lookup nor an address in the link itself reaches the local network), no proxy (it
     * would resolve the name itself), no cookies, no credentials, no cache. Redirects are followed
     * here, each hop checked ([hop]); http never follows https.
     */
    class Pages(
        resolve: (String) -> Array<InetAddress> = InetAddress::getAllByName,
        private val public: (InetAddress) -> Boolean = ::isPublic,
    ) {
        private val client = OkHttpClient.Builder()
            .dns(PublicDns(resolve, public))
            .socketFactory(PublicSockets(public))
            .proxy(Proxy.NO_PROXY)
            .followRedirects(false)
            .followSslRedirects(false)
            .retryOnConnectionFailure(false)
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(8, TimeUnit.SECONDS)
            .build()

        /**
         * The page at [url]: an HTML answer of 200 only, at most [totalMs] in all (enforced on the
         * socket: the call's timeout, and the call is cancelled with the coroutine). [on] is asked
         * before each hop: switched off, no further page is asked.
         */
        suspend fun page(url: String, on: () -> Boolean = { true }, totalMs: Long = TOTAL_MS): String? {
            val until = System.nanoTime() + totalMs * 1_000_000
            var at = url.toHttpUrlOrNull() ?: return null
            repeat(MAX_HOPS + 1) {
                if (!on() || !hop(at)) return null
                val left = (until - System.nanoTime()) / 1_000_000
                if (left <= 0) return null
                val call = client.newCall(
                    Request.Builder().url(at)
                        .header("User-Agent", USER_AGENT)
                        .header("Accept", "text/html, application/xhtml+xml;q=0.9, */*;q=0.1")
                        .build(),
                )
                call.timeout().timeout(left, TimeUnit.MILLISECONDS)
                when (val answer = ask(call)) {
                    is Answer.Page -> return answer.html
                    is Answer.Moved -> at = next(at, answer.location) ?: return null
                }
            }
            return null
        }

        companion object {
            /** Where a redirect from [at] to [location] goes; null for https to http (never followed). */
            fun next(at: HttpUrl, location: String): HttpUrl? =
                at.resolve(location)?.takeIf { it.isHttps || !at.isHttps }
        }

        private sealed interface Answer {
            data class Page(val html: String?) : Answer
            data class Moved(val location: String) : Answer
        }

        /** [call], its answer read on OkHttp's thread; cancelling the coroutine cancels the call. */
        private suspend fun ask(call: Call): Answer = suspendCancellableCoroutine { cont ->
            cont.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) = cont.resumeWithException(e)
                override fun onResponse(call: Call, response: Response) {
                    val answer = try {
                        response.use { answer(it) }
                    } catch (e: Exception) {
                        // Not only IOException: OkHttp rethrows anything else on its own thread,
                        // where it would end the app (a page's Content-Length of -5 does it).
                        cont.resumeWithException(e)
                        return
                    }
                    cont.resume(answer)
                }
            })
        }

        /** A redirect's Location, or the answer's HTML (its first [MAX_BYTES]; null when it isn't HTML or not 200). */
        private fun answer(response: Response): Answer {
            if (response.code in 300..399) return response.header("Location")?.let { Answer.Moved(it) } ?: Answer.Page(null)
            if (response.code != 200) return Answer.Page(null)
            val body = response.body ?: return Answer.Page(null)
            val type = body.contentType()
            if (type != null && !type.toString().contains("html", ignoreCase = true)) return Answer.Page(null)
            val source = body.source()
            source.request(MAX_BYTES.toLong())
            val bytes = source.buffer.readByteArray(minOf(source.buffer.size, MAX_BYTES.toLong()))
            return Answer.Page(String(bytes, runCatching { type?.charset() }.getOrNull() ?: Charsets.UTF_8))
        }
    }

    /** A name resolved to its addresses, all of them public, or refused (none is used). */
    private class PublicDns(private val resolve: (String) -> Array<InetAddress>, private val public: (InetAddress) -> Boolean) : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            val addresses = try {
                resolve(hostname).toList()
            } catch (e: Exception) {
                throw (e as? UnknownHostException ?: UnknownHostException(hostname).apply { initCause(e) })
            }
            if (addresses.isEmpty() || !addresses.all(public)) throw UnknownHostException("not on the internet")
            return addresses
        }
    }

    /** Sockets that connect only to a public address: the one actually connected to is checked. */
    class PublicSockets(private val public: (InetAddress) -> Boolean) : SocketFactory() {
        private inner class Checked : Socket() {
            override fun connect(endpoint: SocketAddress?, timeout: Int) {
                val address = (endpoint as? InetSocketAddress)?.address
                if (address == null || !public(address)) throw ConnectException("not on the internet")
                super.connect(endpoint, timeout)
            }
        }

        override fun createSocket(): Socket = Checked()
        override fun createSocket(host: String, port: Int): Socket =
            Checked().apply { connect(InetSocketAddress(host, port)) }
        override fun createSocket(host: String, port: Int, localHost: InetAddress?, localPort: Int): Socket =
            Checked().apply { bind(InetSocketAddress(localHost, localPort)); connect(InetSocketAddress(host, port)) }
        override fun createSocket(host: InetAddress, port: Int): Socket =
            Checked().apply { connect(InetSocketAddress(host, port)) }
        override fun createSocket(address: InetAddress, port: Int, localAddress: InetAddress?, localPort: Int): Socket =
            Checked().apply { bind(InetSocketAddress(localAddress, localPort)); connect(InetSocketAddress(address, port)) }
    }

    companion object {
        /** A page read at most this far (the web's NATIVE_MAX_CHARS). */
        private const val MAX_BYTES = 1024 * 1024

        /** The whole read of a page, its redirects included. */
        const val TOTAL_MS = 15_000L

        /** Redirects followed at most. */
        private const val MAX_HOPS = 5

        /** Links of one task whose pages are read at most; the rest keep their address. */
        const val MAX_LINKS = 20

        /** Pages read at the same time at most. */
        const val AT_ONCE = 4

        /** Who reads the page, as the site sees it: the app's name only (no device, no version). */
        const val USER_AGENT = "Ensydo"

        /** The app's reader (one connection pool for all reads). */
        private val PAGES by lazy { Pages() }

        /** Names only a local network answers: never resolved. */
        private val LOCAL_SUFFIXES = listOf(".local", ".lan", ".home.arpa", ".internal")

        /**
         * A hop may be asked: http or https, and a host name that can be on the internet (not a
         * single label such as `router` or `localhost`, not `.local`, `.lan`, `.home.arpa`,
         * `.internal`). Its addresses are checked when it's resolved and connected to ([Pages]).
         */
        fun hop(url: HttpUrl): Boolean {
            if (url.scheme != "http" && url.scheme != "https") return false
            val host = url.host.lowercase().trimEnd('.')
            if (host.isEmpty()) return false
            if (host.contains(':') || host.all { it.isDigit() || it == '.' }) return true
            if (!host.contains('.')) return false
            return LOCAL_SUFFIXES.none { host.endsWith(it) || host == it.drop(1) }
        }

        /**
         * An address on the internet: not this phone (loopback, any), the network it's on (private,
         * link-local, IPv6's unique local, the carrier's shared 100.64/10), a benchmark (198.18/15) or
         * a multicast group. An IPv6 address that carries an IPv4 one (mapped ::ffff:a.b.c.d,
         * compatible ::a.b.c.d, NAT64 64:ff9b::/96, 6to4 2002::/16) is judged by that IPv4 address.
         * A link typed into a task never makes the phone read a page on the local network.
         */
        fun isPublic(address: InetAddress): Boolean {
            if (address.isLoopbackAddress || address.isAnyLocalAddress || address.isLinkLocalAddress ||
                address.isSiteLocalAddress || address.isMulticastAddress
            ) return false
            val b = address.address
            fun u(i: Int) = b[i].toInt() and 0xff
            return when (address) {
                is Inet4Address -> {
                    val first = u(0)
                    val second = u(1)
                    // 0/8 ("this network"), 100.64/10 (shared), 192.0.0/24, 198.18/15 (benchmarks) and 240/4 (reserved, broadcast).
                    !(first == 0 || (first == 100 && second in 64..127) || (first == 192 && second == 0 && u(2) == 0) ||
                        (first == 198 && second in 18..19) || first >= 240)
                }
                is Inet6Address -> {
                    // fc00::/7 (unique local).
                    if (u(0) and 0xfe == 0xfc) return false
                    fun v4(from: Int) = isPublic(InetAddress.getByAddress(b.copyOfRange(from, from + 4)))
                    val zeros = (0 until 10).all { b[it].toInt() == 0 }
                    when {
                        // ::ffff:a.b.c.d (mapped) and ::a.b.c.d (compatible).
                        zeros && u(10) == 0xff && u(11) == 0xff -> v4(12)
                        zeros && u(10) == 0 && u(11) == 0 -> v4(12)
                        // 64:ff9b:1::/48 (NAT64 for local use).
                        u(0) == 0 && u(1) == 0x64 && u(2) == 0xff && u(3) == 0x9b && u(4) == 0 && u(5) == 1 -> false
                        // 64:ff9b::/96 (NAT64).
                        u(0) == 0 && u(1) == 0x64 && u(2) == 0xff && u(3) == 0x9b && (4 until 12).all { b[it].toInt() == 0 } -> v4(12)
                        // 2002::/16 (6to4).
                        u(0) == 0x20 && u(1) == 0x02 -> v4(2)
                        else -> true
                    }
                }
                else -> false
            }
        }
    }
}
