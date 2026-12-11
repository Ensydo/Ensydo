package com.ensydo.app

import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import javax.net.SocketFactory

/**
 * Plain-http requests to a computer on this phone's own network (Ask's model on a home computer:
 * Ollama, LM Studio; t0eCIQXR), for LocalNetworkPlugin.
 *
 * Why a socket of its own: the app's page is https (mixed content blocks http from it) and the
 * app allows no cleartext (Android's default for its target, which HttpURLConnection and OkHttp
 * enforce). Rather than allow cleartext to every host for the whole app, this one path speaks
 * HTTP/1.1 itself and only to private addresses (loopback, link-local, the private ranges, CGNAT as
 * Tailscale uses, IPv6 ULA): nothing leaves the person's own network unencrypted.
 */
object LanHttp {
    class Reply(val status: Int, val body: String)

    class Refused(message: String) : IOException(message)

    /** Whether `a` is on the person's own network (never routed over the internet). */
    fun isPrivate(a: InetAddress): Boolean {
        if (a.isLoopbackAddress || a.isLinkLocalAddress || a.isSiteLocalAddress) return true
        val b = a.address
        if (a is Inet4Address) {
            val first = b[0].toInt() and 0xff
            val second = b[1].toInt() and 0xff
            // 100.64.0.0/10: carrier-grade NAT, and Tailscale's addresses
            return first == 100 && second in 64..127
        }
        // fc00::/7: unique local
        return a is Inet6Address && (b[0].toInt() and 0xfe) == 0xfc
    }

    /**
     * The address to send to among those a name resolves to: the first private one (a home
     * computer's name often resolves to its public IPv6 address first), null when none is.
     */
    fun privateOf(addresses: Array<InetAddress>): InetAddress? = addresses.firstOrNull { isPrivate(it) }

    /**
     * Sends a request to `url` (http only, a private address only; a name is resolved once and
     * the address it connects to is the one checked) and reads the whole reply. `timeoutMs` is
     * per read: a home model may think for minutes, but never goes silent that long. `onSocket`
     * gets the socket before it connects, so the request can be cancelled by closing it.
     */
    fun request(
        url: String,
        method: String,
        headers: Map<String, String>,
        body: String?,
        connectTimeoutMs: Int,
        timeoutMs: Int,
        sockets: SocketFactory = SocketFactory.getDefault(),
        onSocket: (Socket) -> Unit = {},
    ): Reply {
        if (!METHOD.matches(method)) throw Refused("Not a method: $method")
        val uri = try {
            URI(url)
        } catch (e: Exception) {
            throw Refused("Not an address: $url")
        }
        if (uri.scheme != "http") throw Refused("Only http here")
        val host = uri.host ?: throw Refused("Not an address: $url")
        val address = privateOf(InetAddress.getAllByName(host.removePrefix("[").removeSuffix("]")))
            ?: throw Refused("Plain http only to a computer on your network")
        val port = if (uri.port == -1) 80 else uri.port
        val path = (uri.rawPath?.ifEmpty { null } ?: "/") + (uri.rawQuery?.let { "?$it" } ?: "")
        val bytes = body?.toByteArray(Charsets.UTF_8)

        sockets.createSocket().use { socket ->
            onSocket(socket)
            socket.connect(InetSocketAddress(address, port), connectTimeoutMs)
            socket.soTimeout = timeoutMs
            val hostHeader = if (host.contains(':') && !host.startsWith("[")) "[$host]" else host
            val head = StringBuilder()
                .append("$method $path HTTP/1.1\r\n")
                .append("Host: $hostHeader${if (uri.port == -1) "" else ":$port"}\r\n")
                .append("Connection: close\r\n")
                .append("Accept-Encoding: identity\r\n")
            for ((k, v) in headers) {
                // No header injection through a value
                if (k.any { it == '\r' || it == '\n' || it == ':' } || v.any { it == '\r' || it == '\n' }) continue
                if (k.equals("host", true) || k.equals("connection", true) || k.equals("content-length", true)) continue
                head.append("$k: $v\r\n")
            }
            if (bytes != null) head.append("Content-Length: ${bytes.size}\r\n")
            head.append("\r\n")
            val out = socket.getOutputStream()
            out.write(head.toString().toByteArray(Charsets.ISO_8859_1))
            if (bytes != null) out.write(bytes)
            out.flush()
            return read(BufferedInputStream(socket.getInputStream()))
        }
    }

    /** Reads a reply: status line, headers, then a body by Content-Length, chunked, or to the end. */
    internal fun read(input: InputStream): Reply {
        val statusLine = line(input) ?: throw IOException("No reply")
        val status = statusLine.split(' ').getOrNull(1)?.toIntOrNull() ?: throw IOException("Not HTTP: $statusLine")
        var length = -1L
        var chunked = false
        var lines = 0
        while (true) {
            val h = line(input) ?: throw IOException("Cut off")
            if (++lines > MAX_HEADERS) throw IOException("Too many header lines")
            if (h.isEmpty()) break
            val colon = h.indexOf(':')
            if (colon < 0) continue
            val name = h.substring(0, colon).trim().lowercase()
            val value = h.substring(colon + 1).trim()
            if (name == "content-length") length = value.toLongOrNull() ?: -1
            if (name == "transfer-encoding" && value.lowercase().contains("chunked")) chunked = true
        }
        val body = ByteArrayOutputStream()
        when {
            chunked -> while (true) {
                val size = (line(input) ?: throw IOException("Cut off")).substringBefore(';').trim().toLong(16)
                if (size == 0L) break
                copy(input, body, size)
                line(input)
            }
            length >= 0 -> copy(input, body, length)
            else -> copy(input, body, MAX_BODY + 1, toEnd = true)
        }
        return Reply(status, body.toString(Charsets.UTF_8.name()))
    }

    /** Copies `n` bytes (or, `toEnd`, up to the end of the stream), never more than MAX_BODY in all */
    private fun copy(input: InputStream, out: ByteArrayOutputStream, n: Long, toEnd: Boolean = false) {
        if (!toEnd && out.size() + n > MAX_BODY) throw IOException("Reply too large")
        val buf = ByteArray(8192)
        var left = n
        while (left > 0) {
            val r = input.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
            if (r < 0) {
                if (toEnd) return
                throw IOException("Cut off")
            }
            out.write(buf, 0, r)
            left -= r
            if (out.size() > MAX_BODY) throw IOException("Reply too large")
        }
    }

    /** One CRLF-ended line (headers are ASCII), null at the end of the stream */
    private fun line(input: InputStream): String? {
        val sb = StringBuilder()
        while (true) {
            val c = input.read()
            if (c < 0) return if (sb.isEmpty()) null else sb.toString()
            if (c == '\n'.code) return sb.toString().removeSuffix("\r")
            sb.append(c.toChar())
            if (sb.length > 16_384) throw IOException("Header line too long")
        }
    }

    /**
     * The hosts to try on a network with `address`/`prefix`: every host of the subnet, at most the
     * /24 around this phone's address (a bigger network isn't scanned whole), never itself.
     */
    fun hosts(address: Inet4Address, prefix: Int): List<Inet4Address> {
        val p = prefix.coerceIn(24, 30)
        val own = address.address.fold(0L) { acc, b -> (acc shl 8) or (b.toLong() and 0xff) }
        val mask = (0xffffffffL shl (32 - p)) and 0xffffffffL
        val net = own and mask
        val last = net or (mask.inv() and 0xffffffffL)
        return ((net + 1) until last).filter { it != own }.map { n ->
            InetAddress.getByAddress(
                byteArrayOf((n shr 24).toByte(), (n shr 16).toByte(), (n shr 8).toByte(), n.toByte()),
            ) as Inet4Address
        }
    }

    internal const val MAX_BODY = 8L * 1024 * 1024
    private const val MAX_HEADERS = 200
    private val METHOD = Regex("^[A-Z]{1,16}$")
}
