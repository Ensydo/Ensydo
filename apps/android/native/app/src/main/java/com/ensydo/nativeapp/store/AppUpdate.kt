package com.ensydo.nativeapp.store

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import com.ensydo.nativeapp.AppId
import com.ensydo.nativeapp.BuildConfig
import com.ensydo.nativeapp.core.Http
import com.ensydo.nativeapp.ui.DEFAULT_SERVER
import com.ensydo.nativeapp.ui.SITE_DOWNLOADS
import com.ensydo.nativeapp.ui.openInBrowser
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import kotlin.coroutines.resume

/** A newer version of this app, offered in the account menu: on Google Play, or a release's page. */
sealed interface UpdateOffer {
    data object Play : UpdateOffer

    data class Release(val url: String) : UpdateOffer
}

/**
 * New versions of the app (the web's native/play-update.ts and native/update.ts): Google Play's for
 * an app Play installed, and only for one it didn't (our own APKs) the releases, read through the
 * app's server (`/api/app/releases`, crates/ensydo-server/src/releases.rs). A newer one is only
 * offered in the account menu; an update started on Play and left half way is resumed. Asked at a
 * start and as the app comes back, after it opened: without Play or a network nothing happens.
 */
// @feature:platform.update
class AppUpdate internal constructor(
    /** What Play knows (PlayUpdate.info): `state`, `versionCode`, `immediate`. */
    private val info: suspend () -> JSONObject,
    /** The releases' JSON from a server; throws or null when it didn't answer. */
    private val releases: suspend (server: String) -> String?,
    /** The installed version code, or 0 where the releases aren't this app's. */
    private val installed: Int,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val offered = MutableStateFlow<UpdateOffer?>(null)

    /** The newer version there is, or null. */
    val offer: StateFlow<UpdateOffer?> = offered.asStateFlow()

    /** When Play's screen was last shown in this run of the app. */
    @Volatile
    private var lastPrompt: Long? = null

    @Volatile
    private var lastAsked: Long? = null

    /**
     * At a start ([away] null) or back after [away] ms. [server]: the session's, or null without an
     * account. [resume] shows Play's screen again for an update left half way.
     */
    suspend fun check(server: String?, away: Long?, resume: suspend () -> Unit) {
        val play = info()
        when (play.optString("state")) {
            // Not installed by Play: the only case that asks the releases.
            "unavailable" -> askReleases(server, force = false)
            // Play's own app, and Play didn't answer: its next try says.
            "failed" -> Unit
            else -> when (playPlan(play, now(), lastPrompt, away)) {
                PlayPlan.Resume -> {
                    lastPrompt = now()
                    resume()
                }
                PlayPlan.Offer -> offered.value = UpdateOffer.Play
                PlayPlan.None -> Unit
            }
        }
    }

    /**
     * Update tapped where the server refused this version (the web's update-now.ts): what's offered,
     * else asked for now; null when nothing was found.
     */
    suspend fun find(server: String?): UpdateOffer? {
        offered.value?.let { return it }
        val play = info()
        when (play.optString("state")) {
            "unavailable" -> askReleases(server, force = true)
            "available" -> if (play.optBoolean("immediate")) offered.value = UpdateOffer.Play
            "inProgress" -> return UpdateOffer.Play
        }
        return offered.value
    }

    private suspend fun askReleases(server: String?, force: Boolean) {
        // Local builds have version code 1.
        if (installed <= 1) return
        val at = now()
        if (!force && lastAsked?.let { at - it < CHECK_EVERY_MS } == true) return
        lastAsked = at
        val json = try {
            releases(server ?: DEFAULT_SERVER)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
        newerRelease(json ?: return, installed)?.let { offered.value = UpdateOffer.Release(it) }
    }

    companion object {
        /** After Play's screen was left without updating, it comes again at the next start, or when back after this long. */
        internal const val PROMPT_EVERY_MS = 60 * 60_000L

        /** Back sooner than this (a file picker, the share sheet) never shows Play's screen: it would restart the app in the middle of something. */
        internal const val SHORT_AWAY_MS = 5 * 60_000L

        /** The releases are asked for at most this often. */
        internal const val CHECK_EVERY_MS = 10 * 60_000L

        /** The site's download page, at the Android app. */
        private const val PAGE = "${SITE_DOWNLOADS}#android"

        private val TAG = Regex("android-(\\d+)")

        internal fun playPlan(info: JSONObject, now: Long, lastPrompt: Long?, away: Long?): PlayPlan {
            val due = (away == null || away >= SHORT_AWAY_MS) && (lastPrompt == null || now - lastPrompt >= PROMPT_EVERY_MS)
            return when {
                info.optString("state") == "inProgress" -> if (due) PlayPlan.Resume else PlayPlan.None
                info.optString("state") == "available" && info.optBoolean("immediate") -> PlayPlan.Offer
                else -> PlayPlan.None
            }
        }

        /** The page of the newest `android-<n>` release with n above [installed]; null: none, or not a list of releases. */
        internal fun newerRelease(json: String, installed: Int): String? {
            val all = runCatching { JSONArray(json) }.getOrNull() ?: return null
            return (0 until all.length()).mapNotNull(all::optJSONObject)
                .filter { !it.optBoolean("draft") && !it.optBoolean("prerelease") }
                .mapNotNull { r ->
                    val build = TAG.matchEntire(r.optString("tag_name"))?.groupValues?.get(1)?.toLongOrNull()
                    val page = r.optString("html_url").takeIf { it.startsWith("https://") }
                    if (build != null && page != null && build > installed) build to page else null
                }
                .maxByOrNull { it.first }?.second
        }

        @Volatile
        private var one: AppUpdate? = null

        /** The app's one: its offer outlives the activity. */
        fun of(context: Context): AppUpdate = one ?: synchronized(this) {
            one ?: context.applicationContext.let { app ->
                AppUpdate(
                    info = { withContext(Dispatchers.IO) { suspendCancellableCoroutine { c -> PlayUpdate.info(app) { if (c.isActive) c.resume(it) } } } },
                    releases = { server ->
                        withContext(Dispatchers.IO) {
                            Http(server).send("GET", "/app/releases", listOf("accept" to "application/json"), session = false)
                                .takeIf { it.status == 200 }?.text
                        }
                    },
                    // The releases are the app's under the Capacitor app's ID: beside it, they aren't this app's versions.
                    installed = if (app.packageName == AppId.CAPACITOR) BuildConfig.VERSION_CODE else 0,
                ).also { one = it }
            }
        }

        /** Shows Play's update screen; whether it came up. */
        suspend fun startPlay(activity: Activity): Boolean =
            withContext(Dispatchers.IO) { suspendCancellableCoroutine { c -> PlayUpdate.start(activity) { if (c.isActive) c.resume(it == "started") } } }

        /** Takes [offer]: Play's screen, or the release's page; the site's download page when there's none or Play's screen didn't come. */
        suspend fun take(context: Context, offer: UpdateOffer?) {
            when (offer) {
                is UpdateOffer.Release -> openInBrowser(context, offer.url)
                UpdateOffer.Play -> {
                    val activity = context.activity()
                    if (activity == null || !startPlay(activity)) openInBrowser(context, PAGE)
                }
                null -> openInBrowser(context, PAGE)
            }
        }

        private fun Context.activity(): Activity? =
            generateSequence(this) { (it as? ContextWrapper)?.baseContext }.filterIsInstance<Activity>().firstOrNull()
    }
}

internal enum class PlayPlan { Resume, Offer, None }
