package com.ensydo.nativeapp.store

import android.content.Context
import android.content.SharedPreferences
import com.ensydo.nativeapp.core.Http
import java.io.IOException
import java.net.URI
import java.net.URLDecoder
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** What a Play link of ours tells the app it installs (the web's lib/play-invite.ts). */
sealed interface PlayReferrer {
    val server: String

    /** An invitation: claim [handle] on [server], then sign up with it. */
    data class Invite(override val server: String, val handle: String) : PlayReferrer

    /** A browser signed in to [server]: Continue with the browser first. */
    data class Browser(override val server: String) : PlayReferrer
}

/**
 * The first start of the app Google Play installed from one of our links (vRcXnnYn; the web's
 * lib/play-first-start.ts): the referrer Play hands over, until it was used or an account (or
 * "Just this device") is here. The F-Droid build has none.
 */
// @feature:account.sign-up-invite-only @feature:account.app-handoff
class FirstStart internal constructor(
    private val prefs: () -> SharedPreferences,
    private val referrer: suspend () -> String?,
    /** The handle's token on a server: null when it's used or expired; throws when it didn't answer. */
    private val claim: suspend (server: String, handle: String) -> String?,
) {
    /** What the link asks for; null: no link of ours, or it's done with. Never on the main thread's time. */
    suspend fun look(): PlayReferrer? = withContext(Dispatchers.IO) {
        val done = prefs().getString(DONE, null)
        if (done == OVER) return@withContext null
        parse(referrer())?.takeIf { keyOf(it) != done }
    }

    /** [ref] isn't followed again at a later start (used, or declined). */
    suspend fun done(ref: PlayReferrer) = write(keyOf(ref))

    /** An account or a local profile is here: no later start is the first one. */
    suspend fun over() = write(OVER)

    /** [invite]'s token: used up on the server by asking, so it isn't asked again; null: used before, or expired. Throws without an answer. */
    suspend fun token(invite: PlayReferrer.Invite): String? {
        val token = withContext(Dispatchers.IO) { claim(invite.server, invite.handle) }
        done(invite)
        return token
    }

    private suspend fun write(value: String) = withContext(Dispatchers.IO) {
        if (prefs().getString(DONE, null) != value) prefs().edit().putString(DONE, value).apply()
    }

    companion object {
        private const val PREFS = "first-start"
        private const val DONE = "done"
        private const val OVER = "over"

        /** Handles are 32 random bytes, base64url (crates/ensydo-server/src/invitations.rs). */
        private val HANDLE = Regex("[A-Za-z0-9_-]{43}")

        private val LOOPBACK = setOf("localhost", "127.0.0.1", "[::1]")

        private fun keyOf(ref: PlayReferrer) = when (ref) {
            is PlayReferrer.Invite -> ref.handle
            is PlayReferrer.Browser -> "from ${ref.server}"
        }

        /** Play's referrer; null when it isn't one of ours (`utm_source=google-play&utm_medium=organic`). */
        internal fun parse(raw: String?): PlayReferrer? {
            val q = raw.orEmpty().split('&').mapNotNull { pair ->
                val (k, v) = pair.split('=', limit = 2).takeIf { it.size == 2 } ?: return@mapNotNull null
                runCatching { URLDecoder.decode(k, "UTF-8") to URLDecoder.decode(v, "UTF-8") }.getOrNull()
            }.reversed().toMap() // the first of a name counts, as in the web's URLSearchParams.get
            val server = origin(q["server"] ?: return null) ?: return null
            val handle = q["ensydo_invite"]
            return when {
                handle != null -> if (HANDLE.matches(handle)) PlayReferrer.Invite(server, handle) else null
                q["ensydo_from"] == "web" -> PlayReferrer.Browser(server)
                else -> null
            }
        }

        /**
         * The origin of a server a link from outside may send the app to (the web's `appServer`):
         * any page can make one, so never a server reached in the clear, except this very device.
         */
        internal fun origin(url: String): String? {
            val u = runCatching { URI(url) }.getOrNull() ?: return null
            val scheme = u.scheme?.lowercase()
            val host = u.host?.lowercase()?.ifEmpty { null } ?: return null
            if (scheme != "https" && !(scheme == "http" && host in LOOPBACK)) return null
            val port = u.port.takeIf { it >= 0 && it != if (scheme == "https") 443 else 80 }
            return "$scheme://$host${port?.let { ":$it" }.orEmpty()}"
        }

        /** Asks [server] for the handle's token (`POST /api/auth/invitation/claim`). */
        private fun claimOn(server: String, handle: String): String? {
            val answer = Http(server).send(
                "POST", "/auth/invitation/claim", listOf("content-type" to "application/json"),
                JSONObject().put("handle", handle).toString().toByteArray(), session = false,
            )
            return when (answer.status) {
                200 -> JSONObject(answer.text).getString("token")
                404 -> null
                else -> throw IOException("status ${answer.status}")
            }
        }

        fun of(context: Context): FirstStart {
            val app = context.applicationContext
            return FirstStart(
                prefs = { app.getSharedPreferences(PREFS, Context.MODE_PRIVATE) },
                referrer = { suspendCancellableCoroutine { c -> InstallReferrer.get(app) { if (c.isActive) c.resume(it) } } },
                claim = ::claimOn,
            )
        }
    }
}
