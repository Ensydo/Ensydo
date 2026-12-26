package com.ensydo.nativeapp.core

import com.ensydo.nativeapp.LinkTitles
import java.io.IOException
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.Proxy
import java.net.URL

/** Plain http to a server on the internet: refused before anything is sent. */
class PlainHttpRefused : IOException("plain http only on the own network")

/**
 * A connection to a server's [url]: every request with the session or a log-in goes through here.
 * https to any server; plain http only to this phone or its own network (a self-hosted server at
 * home; [LinkTitles.isPublic]). Over the internet anyone on the way could read the session. The
 * manifest can't say this: it knows no address ranges.
 *
 * A server at home may have a public IPv6 address beside its own one: then only the own one is
 * connected to, as away from home the public one would be the way over the internet.
 */
internal fun serverConnection(url: String, resolve: (String) -> Array<InetAddress> = InetAddress::getAllByName): HttpURLConnection {
    val u = URL(url)
    if (u.protocol.equals("https", ignoreCase = true)) return u.openConnection() as HttpURLConnection
    val all = resolve(u.host)
    val own = all.filterNot { LinkTitles.isPublic(it) }
    if (own.isEmpty()) throw PlainHttpRefused()
    // No proxy: it would get the session in plain text too.
    if (own.size == all.size) return u.openConnection(Proxy.NO_PROXY) as HttpURLConnection
    val address = own.first().hostAddress!!
    val at = URL(u.protocol, if (':' in address) "[$address]" else address, u.port, u.file)
    return (at.openConnection(Proxy.NO_PROXY) as HttpURLConnection).apply { setRequestProperty("Host", u.authority) }
}

/** Whether [url] would be plain http over the internet: for a page the browser opens to log in. Off the main thread. */
internal fun plainHttpRefused(url: String): Boolean =
    try {
        serverConnection(url)
        false
    } catch (_: PlainHttpRefused) {
        true
    } catch (_: IOException) {
        false // Not found: the browser says so.
    }
