package com.ensydo.nativeapp.core

import java.io.IOException
import org.json.JSONObject

/** What answers at a server address somebody typed. */
sealed interface ServerFound {
    /** An Ensydo server, at its [origin]. */
    data class Here(val origin: String) : ServerFound

    /** Nothing, or something else than Ensydo. */
    data object None : ServerFound

    /** Plain http over the internet: never asked ([PlainHttpRefused]). */
    data object Plain : ServerFound

    /** This phone has no network. */
    data object Offline : ServerFound
}

/** Asks the server [typed] for what every sign-in asks first (`/auth/methods`); sends nothing of the person's. Blocking. */
internal fun lookForServer(typed: String, online: () -> Boolean, ask: (String) -> HttpResponse = { Http(it).send("GET", "/auth/methods", session = false) }): ServerFound {
    val origin = typedServer(typed)
    return try {
        val answer = ask(origin)
        // (A page for every address, as many web servers have, is no Ensydo.)
        val ensydo = answer.status == 200 && runCatching { JSONObject(answer.text).has("signup") }.getOrDefault(false)
        if (ensydo) ServerFound.Here(origin) else ServerFound.None
    } catch (_: PlainHttpRefused) {
        ServerFound.Plain
    } catch (_: IOException) {
        if (online()) ServerFound.None else ServerFound.Offline
    } catch (_: IllegalArgumentException) {
        ServerFound.None // No address at all.
    }
}
