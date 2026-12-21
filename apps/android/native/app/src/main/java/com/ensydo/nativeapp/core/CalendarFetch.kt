package com.ensydo.nativeapp.core

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.IDN
import java.net.SocketTimeoutException
import java.net.URI
import java.net.URISyntaxException
import java.net.URL
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.util.Base64
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream
import java.util.zip.InflaterInputStream

/**
 * Fetching an external calendar's ICS file for the core's `calendar` effect (`CalendarOp::Fetch`,
 * crates/ensydo-core/src/screens/calendars.rs), exactly as `packages/kernel/src/shell/calendar-fetch.ts`
 * `fetchCalendarWith` does: the link's form, the headers, `user:pass@` as Basic auth, the kept
 * copy's validators, redirects followed one at a time (5 at most, each link checked again),
 * 10 MB after decompression and 20 s for the whole fetch, and the same error codes. No
 * private-address blocklist (that protects the server): a calendar on the user's own network
 * works. Nothing of a link, its credentials or a body is ever logged.
 */
object CalendarFetch {
    /** `CALENDAR_MAX_BYTES`: the largest calendar taken, after decompression. */
    const val MAX_BYTES = 10 * 1024 * 1024

    /** `CALENDAR_TIMEOUT_MS`: for the whole fetch, redirects included. */
    const val TIMEOUT_MS = 20_000L

    /** `CALENDAR_MAX_REDIRECTS`. */
    const val MAX_REDIRECTS = 5

    /** What a fetch gave: the core's `Answer::Fetched` or `Answer::FetchFailed`. */
    sealed interface Result {
        /** 200 (the file, as UTF-8) or 304 (unchanged; empty). */
        class Fetched(val status: Int, val etag: String?, val lastModified: String?, val body: ByteArray) : Result

        /** One of `calendar-fetch.ts`' codes, with the host's status for `upstream`. */
        data class Failed(val error: String, val upstreamStatus: Int? = null) : Result
    }

    /** A failure with its code (`CalendarFetchFailure`): never the link or the host's message. */
    class Failure(val code: String) : Exception(code)

    /** One answer of the host, redirects not followed (`CalendarHop`). */
    interface Hop {
        val status: Int

        /** A response header (any case), or null. */
        fun header(name: String): String?

        /** The body, decompressed and as UTF-8; throws [Failure] (`too_large`, `timeout`). */
        fun body(): ByteArray
    }

    /** One GET without following redirects, given until `deadline` (ms); throws [Failure] or anything (read as unreachable). */
    fun interface Transport {
        fun get(url: String, headers: List<Pair<String, String>>, deadline: Long): Hop
    }

    /** What a hop asks for: the address without the credentials, and the headers. */
    data class Request(val url: String, val headers: List<Pair<String, String>>)

    /**
     * `calendarLink`: a link as the user pasted it, `webcal(s)://` meaning `https://`; only
     * `http(s)://` with a host. Null: `invalid_url`. Read as the web's `new URL()` reads it, not
     * as [URI] would: tabs and newlines dropped, `\` as `/`, what a URI can't hold (a space, `|`,
     * `{`, non-ASCII) percent-encoded, an international host as its punycode, an empty path `/`.
     */
    fun link(raw: String): URI? {
        val t = raw.trim().replace(Regex("[\t\n\r]"), "").replace(Regex("^webcals?://", RegexOption.IGNORE_CASE), "https://")
        val m = Regex("""^([A-Za-z][A-Za-z0-9+.-]*)://([^/?#\\]*)(.*)$""", RegexOption.DOT_MATCHES_ALL).find(t) ?: return null
        val (rawScheme, authority, rawRest) = m.destructured
        val scheme = rawScheme.lowercase()
        if (scheme != "https" && scheme != "http") return null
        val at = authority.lastIndexOf('@')
        val info = if (at >= 0) authority.substring(0, at) else null
        val hostPort = authority.substring(at + 1)
        val (host, port) = if (hostPort.startsWith("[")) {
            val end = hostPort.indexOf(']')
            if (end < 0) return null
            hostPort.substring(0, end + 1) to hostPort.substring(end + 1)
        } else {
            val colon = hostPort.lastIndexOf(':')
            if (colon >= 0) hostPort.substring(0, colon) to hostPort.substring(colon) else hostPort to ""
        }
        if (host.isEmpty() || !port.matches(Regex("(:\\d*)?"))) return null
        val ascii = if (host.startsWith("[")) {
            host.lowercase()
        } else {
            try {
                IDN.toASCII(percentDecode(host), IDN.ALLOW_UNASSIGNED).lowercase().takeIf { it.isNotEmpty() } ?: return null
            } catch (_: IllegalArgumentException) {
                return null
            }
        }
        // `/` before a query or fragment with no path (`https://host?x`), as the web reads it.
        val rest = loose(rawRest.replace('\\', '/')).let { if (it.startsWith("/")) it else "/$it" }
        val userinfo = info?.let { loose(it).replace("@", "%40") + "@" } ?: ""
        val uri = try {
            URI("$scheme://$userinfo$ascii${port.takeIf { it != ":" } ?: ""}$rest")
        } catch (_: URISyntaxException) {
            return null
        }
        if (uri.isOpaque || hostOf(uri).isEmpty()) return null
        return uri
    }

    /** The characters a URI holds as they are; any other is percent-encoded (UTF-8), and a `%` that isn't one. */
    private const val URI_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~:/?#[]@!$&'()*+,;="

    /** Percent-encodes what a [URI] can't hold, as the web's URL parser does; `%XX` stays. */
    fun loose(s: String): String = buildString {
        var i = 0
        while (i < s.length) {
            val ch = s[i]
            val escape = ch == '%' && i + 2 < s.length && s[i + 1].isHex() && s[i + 2].isHex()
            when {
                escape || ch in URI_CHARS -> append(ch)
                else -> {
                    val cp = s.codePointAt(i)
                    for (b in String(Character.toChars(cp)).toByteArray(Charsets.UTF_8)) append("%%%02X".format(b.toInt() and 0xFF))
                    i += Character.charCount(cp) - 1
                }
            }
            i++
        }
    }

    private fun Char.isHex() = this in '0'..'9' || this in 'a'..'f' || this in 'A'..'F'

    /**
     * A redirect's `Location` against the link it came from (`new URL(location, url)`): read
     * loosely too; the base always has a path (see [link]), so [URI.resolve] keeps its host apart.
     */
    fun redirect(base: URI, location: String): URI? = try {
        link(base.resolve(URI(loose(location.trim().replace('\\', '/')))).toString())
    } catch (_: Exception) {
        null
    }

    /** The authority without its `user:pass@`. */
    private fun hostOf(uri: URI): String = (uri.rawAuthority ?: "").substringAfterLast('@')

    /**
     * `calendarRequest`: the headers (Accept, User-Agent, the validators, Basic auth from the
     * link's percent-decoded `user:pass@`) and the address without the credentials. Throws
     * [IllegalArgumentException] on a credential that isn't valid percent-encoding (as
     * `decodeURIComponent` throws).
     */
    fun request(url: URI, etag: String?, lastModified: String?): Request {
        val headers = buildList {
            add("accept" to "text/calendar, */*;q=0.5")
            add("user-agent" to "ensydo-calendar/1 (+https://ensydo.com)")
            // Decompressed here, the same on every Android version (the platform's own would
            // stop once a header is set).
            add("accept-encoding" to "gzip, deflate")
            if (!etag.isNullOrEmpty()) add("if-none-match" to etag)
            if (!lastModified.isNullOrEmpty()) add("if-modified-since" to lastModified)
            val info = url.rawUserInfo
            if (!info.isNullOrEmpty()) {
                val user = percentDecode(info.substringBefore(':'))
                val pass = if (':' in info) percentDecode(info.substringAfter(':')) else ""
                add("authorization" to "Basic " + Base64.getEncoder().encodeToString("$user:$pass".toByteArray(Charsets.UTF_8)))
            }
        }
        val path = url.rawPath.takeUnless { it.isNullOrEmpty() } ?: "/"
        val query = url.rawQuery?.let { "?$it" } ?: ""
        return Request("${url.scheme.lowercase()}://${hostOf(url)}$path$query", headers)
    }

    /** `decodeURIComponent`: `%XX` as UTF-8 bytes, anything else as it is. */
    fun percentDecode(s: String): String {
        if ('%' !in s) return s
        val out = ByteArrayOutputStream()
        var i = 0
        while (i < s.length) {
            val ch = s[i]
            if (ch == '%') {
                require(i + 3 <= s.length) { "bad escape" }
                val hex = s.substring(i + 1, i + 3)
                out.write(hex.toIntOrNull(16) ?: throw IllegalArgumentException("bad escape"))
                i += 3
            } else {
                out.write(ch.toString().toByteArray(Charsets.UTF_8))
                i++
            }
        }
        // decodeURIComponent throws on a sequence that isn't UTF-8.
        val decoder = Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
        return try {
            decoder.decode(ByteBuffer.wrap(out.toByteArray())).toString()
        } catch (e: java.nio.charset.CharacterCodingException) {
            throw IllegalArgumentException("bad escape", e)
        }
    }

    /**
     * `fetchCalendarWith`: follows up to [MAX_REDIRECTS] redirects within [timeoutMs]. Never
     * throws: a failure comes back as [Result.Failed].
     */
    fun fetch(
        raw: String,
        etag: String?,
        lastModified: String?,
        transport: Transport = HttpTransport,
        timeoutMs: Long = TIMEOUT_MS,
        clock: () -> Long = System::currentTimeMillis,
    ): Result {
        val deadline = clock() + timeoutMs
        var url = link(raw) ?: return Result.Failed("invalid_url")
        try {
            repeat(MAX_REDIRECTS + 1) {
                if (clock() >= deadline) return Result.Failed("timeout")
                val req = request(url, etag, lastModified)
                val res = transport.get(req.url, req.headers, deadline)
                val gotEtag = res.header("etag")
                val gotModified = res.header("last-modified")
                if (res.status == 304) return Result.Fetched(304, gotEtag, gotModified, ByteArray(0))
                if (res.status in 300..399) {
                    val location = res.header("location") ?: return Result.Failed("upstream", res.status)
                    url = redirect(url, location) ?: return Result.Failed("upstream", res.status)
                    // On to the next hop.
                    return@repeat
                }
                if (res.status != 200) return Result.Failed("upstream", res.status)
                return Result.Fetched(200, gotEtag, gotModified, res.body())
            }
            return Result.Failed("too_many_redirects")
        } catch (e: Failure) {
            return Result.Failed(e.code)
        } catch (_: Exception) {
            return Result.Failed(if (clock() >= deadline) "timeout" else "unreachable")
        }
    }

    /** `TextDecoder().decode`: malformed bytes as U+FFFD, a leading BOM dropped; back to UTF-8 bytes. */
    fun utf8(bytes: ByteArray): ByteArray {
        val text = String(bytes, Charsets.UTF_8).removePrefix("\uFEFF")
        return text.toByteArray(Charsets.UTF_8)
    }

    /** Ends a hop's connection at the fetch's deadline, so a host that trickles can't hold it past it. */
    private val watchdog: ScheduledExecutorService =
        Executors.newSingleThreadScheduledExecutor { Thread(it, "ensydo-calendar-deadline").apply { isDaemon = true } }

    /** The platform's HTTP ([HttpURLConnection]), one hop at a time. */
    object HttpTransport : Transport {
        override fun get(url: String, headers: List<Pair<String, String>>, deadline: Long): Hop {
            val left = (deadline - System.currentTimeMillis()).coerceAtLeast(1)
            val conn = try {
                URL(url).openConnection() as HttpURLConnection
            } catch (_: Exception) {
                throw Failure("unreachable")
            }
            val stop = watchdog.schedule({ conn.disconnect() }, left, TimeUnit.MILLISECONDS)
            fun failure(e: Exception): Failure = when {
                e is Failure -> e
                e is SocketTimeoutException || System.currentTimeMillis() >= deadline -> Failure("timeout")
                else -> Failure("unreachable")
            }
            try {
                conn.requestMethod = "GET"
                conn.instanceFollowRedirects = false
                conn.useCaches = false
                conn.connectTimeout = left.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
                conn.readTimeout = left.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
                for ((name, value) in headers) conn.setRequestProperty(name, value)
                val code = conn.responseCode
                // Read now: a hop that isn't the file is closed at once.
                val found = HEADERS.associateWith { conn.getHeaderField(it) }
                return object : Hop {
                    override val status = code

                    override fun header(name: String): String? = found[name.lowercase()]

                    override fun body(): ByteArray = try {
                        if ((found["content-length"]?.toLongOrNull() ?: 0) > MAX_BYTES) throw Failure("too_large")
                        utf8(readCapped(decoded(conn.inputStream, found["content-encoding"]), deadline = deadline))
                    } catch (e: Exception) {
                        throw failure(e)
                    } finally {
                        stop.cancel(false)
                        conn.disconnect()
                    }
                }.also { if (code != 200) close(conn, stop) }
            } catch (e: Exception) {
                close(conn, stop)
                throw failure(e)
            }
        }

        /** The response headers a fetch reads. */
        private val HEADERS = listOf("etag", "last-modified", "location", "content-length", "content-encoding")

        private fun close(conn: HttpURLConnection, stop: java.util.concurrent.ScheduledFuture<*>) {
            stop.cancel(false)
            conn.disconnect()
        }

        /** The body as the host encoded it: gzip and deflate undone, anything else as it came. */
        private fun decoded(stream: InputStream, encoding: String?): InputStream = when (encoding?.trim()?.lowercase()) {
            "gzip", "x-gzip" -> GZIPInputStream(stream)
            "deflate" -> InflaterInputStream(stream)
            else -> stream
        }
    }

    /**
     * Reads [stream] whole: [Failure] `too_large` past [max], `timeout` once a read ends past
     * [deadline] (a host that trickles; the watchdog's disconnect may not end a blocked read on
     * every platform, the read timeout then does).
     */
    fun readCapped(stream: InputStream, max: Int = MAX_BYTES, deadline: Long = Long.MAX_VALUE): ByteArray = stream.use { input ->
        val out = ByteArrayOutputStream()
        val buf = ByteArray(64 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            if (out.size() + n > max) throw Failure("too_large")
            if (System.currentTimeMillis() >= deadline) throw Failure("timeout")
            out.write(buf, 0, n)
        }
        out.toByteArray()
    }

    /** The result as the core's answer (`Answer::Fetched` with its body's bytes, or `Answer::FetchFailed`). */
    fun answer(result: Result): Pair<String, ByteArray> = when (result) {
        is Result.Fetched -> {
            fun str(s: String?) = if (s == null) "null" else org.json.JSONObject.quote(s)
            """{"answer":"fetched","status":${result.status},"etag":${str(result.etag)},"lastModified":${str(result.lastModified)},"body":{"${'$'}bytes":[0,${result.body.size}]}}""" to result.body
        }
        is Result.Failed ->
            """{"answer":"fetchFailed","error":${org.json.JSONObject.quote(result.error)},"upstreamStatus":${result.upstreamStatus ?: "null"}}""" to ByteArray(0)
    }
}
