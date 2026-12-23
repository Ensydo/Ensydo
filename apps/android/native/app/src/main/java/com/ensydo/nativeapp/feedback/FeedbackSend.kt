package com.ensydo.nativeapp.feedback

import android.content.Context
import android.content.res.Resources
import android.os.Build
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.BuildConfig
import org.json.JSONObject

/**
 * Send feedback (ouzTWmji), the app's side: the form's state, the device info it offers, and the
 * core's `feedback/send` event that sends it (crates/ensydo-core features/feedback.rs builds the
 * request, the web's send-feedback.svelte.ts). A screenshot is [FeedbackShot]'s.
 */
enum class FeedbackSend {
    /** The form is open, nothing sent yet. */
    Idle,

    /** Send was tapped: the core is at it. */
    Sending,

    /** The server took it. */
    Sent,

    /** Not now (offline, the server away): the core keeps it, and it goes by itself. */
    Kept,

    /** Not even kept (the core couldn't): the text stays to send again. */
    Later,

    /** The server refused it for good (an address it doesn't take). */
    Refused,
    ;

    companion object {
        /** The core's outcome (`sent`, `kept`, `later`, `refused`). */
        fun of(outcome: String): FeedbackSend = when (outcome) {
            "sent" -> Sent
            "kept" -> Kept
            "refused" -> Refused
            else -> Later
        }
    }
}

/**
 * What "Include device info" sends, as "See what's sent" shows it (the web's `deviceInfo()`): the
 * app's version, the system, the phone's model and the languages. No task content, no keys.
 */
@Immutable
data class FeedbackDevice(val version: String, val platform: String, val device: String?, val language: String) {
    fun toJson(): JSONObject = JSONObject()
        .put("version", version)
        .put("platform", platform)
        .put("language", language)
        .apply { if (!device.isNullOrBlank()) put("device", device) }

    companion object {
        /** This phone's, [locale] the app's language (the web's `Android 15 (Android app)`, `de (de-DE)`). */
        fun of(locale: String): FeedbackDevice = FeedbackDevice(
            version = BuildConfig.VERSION_NAME,
            platform = "Android ${Build.VERSION.RELEASE} (Android app)",
            device = Build.MODEL?.trim()?.takeIf { it.isNotEmpty() },
            language = "$locale (${Resources.getSystem().configuration.locales[0].toLanguageTag()})",
        )
    }
}

/** The app's language as the web names it (`getLocale()`): `de` or `en`. */
fun feedbackLocale(context: Context): String =
    if (context.resources.configuration.locales[0].language == "de") "de" else "en"

/** Whether two servers are the same: their origins, case and a trailing `/` aside (the core's check). */
fun sameServer(a: String, b: String): Boolean =
    a.isNotBlank() && a.trim().trimEnd('/').lowercase() == b.trim().trimEnd('/').lowercase()

/** Whether a typed address can go (the web's `isFeedbackEmail`, roughly): empty, or one the server takes. */
fun feedbackEmailOk(email: String): Boolean =
    email.isBlank() || (email.trim().length <= 254 && Regex("^[^\\s@]+@[^\\s@.]+(\\.[^\\s@.]+)+$").matches(email.trim()))

/** What the form sends: the text, the app's language, the device info when it's on, an address when typed, a screenshot when added. */
@Immutable
data class FeedbackDraft(val text: String, val locale: String, val device: FeedbackDevice?, val email: String?, val shot: FeedbackShot? = null) {
    /** The core's `feedback/send`: to [server], from an app signed in to [home] (empty, [local]: no account). With a screenshot it reads its file: off the main thread. */
    fun event(now: Long, server: String, home: String, local: Boolean): JSONObject = feedbackEvent("send", now, server, home, local)
        .put("text", text)
        .put("locale", locale)
        .apply {
            device?.let { put("device", it.toJson()) }
            email?.trim()?.takeIf { it.isNotEmpty() }?.let { put("email", it) }
            shot?.let { put("screenshot", JSONObject().put("type", it.type).put("data", it.data())) }
        }
}

/** The core's `feedback` [event] at [now], for the server that takes feedback ([server]), from an app signed in to [home]. */
fun feedbackEvent(event: String, now: Long, server: String, home: String, local: Boolean): JSONObject = JSONObject()
    .put("feature", "feedback")
    .put("event", event)
    .put("now", now)
    .put("server", server)
    .put("home", home)
    .put("local", local)
