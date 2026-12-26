package com.ensydo.nativeapp.core

import com.ensydo.nativeapp.LinkTitles
import java.io.IOException
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.MalformedURLException
import java.net.Proxy
import java.net.URL
import java.util.Locale

/**
 * The server somebody typed, as the web reads it (LoginScreen's `origin`): its origin, and https when
 * they named neither. http is only ever what they typed themselves, never tried after https failed.
 * What is no address stays as typed: nothing answers there, and the sheet says so.
 */
internal fun typedServer(typed: String): String {
    val text = typed.trim().trimEnd('/')
    if (text.isEmpty()) return text
    // (A slash too many after the scheme is read as the web reads it.)
    val scheme = Regex("^(https?)://+", RegexOption.IGNORE_CASE)
    val full = if (scheme.containsMatchIn(text)) scheme.replace(text, "$1://") else "https://$text"
    val url = try {
        URL(full)
    } catch (_: MalformedURLException) {
        return full
    }
    if (url.host.isEmpty()) return full
    val port = if (url.port == -1 || url.port == url.defaultPort) "" else ":${url.port}"
    return "${url.protocol.lowercase(Locale.ROOT)}://${url.host.lowercase(Locale.ROOT)}$port"
}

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
    // Without a host the lookup here says this phone, but Android's client goes to x for http:///x.
    if (u.host.isEmpty()) throw PlainHttpRefused()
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
