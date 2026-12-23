package com.ensydo.app

import android.content.Context
import android.content.pm.PackageManager
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import org.unifiedpush.android.connector.UnifiedPush

/**
 * Instant sync: how the server wakes this app when the user's data changed elsewhere (a "wake"
 * push, no content), so the background run syncs at once instead of within 15 minutes.
 *
 * Transports, the first that works:
 * 1. A UnifiedPush distributor the user picked in Settings (ntfy, NextPush, Sunup, ...).
 * 2. FCM, in the Play build, with Google Play services, when the server sends through the same
 *    Firebase project as this build (Fcm.kt; the F-Droid build has none).
 * 3. The only UnifiedPush distributor installed.
 * 4. None: the 15-minute background sync only.
 *
 * The web code (src/lib/native/wake.ts) asks with the server's VAPID key and Firebase project
 * (`wake`), and sends the endpoint or token it gets back to the server. Endpoints and tokens come
 * later (PushService, Fcm), so a change tells the web code again (`changed`). See
 * docs/architecture.md ("Instant sync").
 */
object Push {

    private const val TAG = "EnsydoPush"
    private const val PREFS = "ensydo-push"

    /** The user's choice in Settings: "auto", "fcm", "off", or a distributor's package. */
    private const val CHOICE = "choice"
    private const val SERVER = "server"
    private const val UP_ENDPOINT = "upEndpoint"
    private const val UP_P256DH = "upP256dh"
    private const val UP_AUTH = "upAuth"
    private const val UP_ERROR = "upError"
    private const val UP_VAPID = "upVapid"
    private const val FCM_TOKEN = "fcmToken"
    private const val LAST_WAKE = "lastWake"

    /** When the distributor was last asked for an endpoint ([register]) or refused it ([upFailed]). */
    private const val UP_TRIED = "upTried"

    /** A refused registration is asked again by itself at most this often. */
    private const val UP_RETRY_MS = 3_600_000L

    /** The time (a test moves it). */
    @Volatile
    internal var clock: () -> Long = System::currentTimeMillis

    /** Asks the saved distributor for an endpoint (a test counts). */
    @Volatile
    internal var upRegister: (Context, String?) -> Unit = { c, vapid -> UnifiedPush.register(c, messageForDistributor = "Ensydo", vapid = vapid) }

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** UnifiedPush distributors installed (not this app, which embeds none). */
    fun distributors(c: Context): List<String> =
        try {
            UnifiedPush.getDistributors(c).filter { it != c.packageName }
        } catch (e: Exception) {
            Log.e(TAG, "distributors", e)
            emptyList()
        }

    private fun label(c: Context, pkg: String): String =
        try {
            val pm = c.packageManager
            pm.getApplicationLabel(pm.getApplicationInfo(pkg, PackageManager.GET_META_DATA)).toString()
        } catch (_: Exception) {
            pkg
        }

    /** What the server can do (GET /api/push/wake), kept for registrations without the web code. */
    private data class Server(val vapidKey: String?, val fcmProject: String?)

    private fun server(c: Context): Server {
        val o = prefs(c).getString(SERVER, null)?.let { JSONObject(it) } ?: return Server(null, null)
        return Server(o.optString("vapidKey").ifEmpty { null }, o.optString("fcmProject").ifEmpty { null })
    }

    private fun choice(c: Context) = prefs(c).getString(CHOICE, "auto")!!

    /** The transport to use now: "fcm", "up:<package>", or null. */
    private fun pick(c: Context, s: Server): String? {
        val distributors = distributors(c)
        val fcm = Fcm.available(c, s.fcmProject)
        return when (val ch = choice(c)) {
            "off" -> null
            "fcm" -> if (fcm) "fcm" else null
            "auto" -> when {
                fcm -> "fcm"
                distributors.size == 1 -> "up:${distributors[0]}"
                else -> UnifiedPush.getSavedDistributor(c)?.takeIf { it in distributors }?.let { "up:$it" }
            }
            else -> if (ch in distributors) "up:$ch" else null
        }
    }

    /**
     * Called by the web code with what the server supports (`vapidKey`, `fcmProject`); registers
     * where needed and returns what to send to the server now (see `state`).
     */
    fun wake(c: Context, vapidKey: String?, fcmProject: String?): JSONObject {
        prefs(c).edit().putString(SERVER, JSONObject().put("vapidKey", vapidKey ?: "").put("fcmProject", fcmProject ?: "").toString()).apply()
        register(c)
        return state(c)
    }

    /** (Re)registers with the picked transport, and lets go of the other. */
    fun register(c: Context) {
        val s = server(c)
        val t = pick(c, s)
        if (t?.startsWith("up:") == true) {
            val pkg = t.removePrefix("up:")
            try {
                val p = prefs(c)
                if (UnifiedPush.getSavedDistributor(c) != pkg) {
                    UnifiedPush.saveDistributor(c, pkg)
                    p.edit().remove(UP_ENDPOINT).remove(UP_ERROR).apply()
                }
                // After a refusal or an UNREGISTERED (the user, or the distributor reset or updated),
                // again by itself only an hour on (each refusal starts a run whose syncWake comes
                // here: it would ask without end); at once on the user's pick ([choose]).
                val waits = p.getString(UP_ERROR, null) != null && clock() - p.getLong(UP_TRIED, 0L) < UP_RETRY_MS
                // Again only when there's no endpoint yet or the server's key changed (another
                // server): the distributor keeps the registration.
                if (!waits && (p.getString(UP_ENDPOINT, null) == null || p.getString(UP_VAPID, null) != s.vapidKey)) {
                    p.edit().putString(UP_VAPID, s.vapidKey).putLong(UP_TRIED, clock()).apply()
                    upRegister(c, s.vapidKey)
                }
            } catch (e: Exception) {
                Log.e(TAG, "UnifiedPush register", e)
                prefs(c).edit().putString(UP_ERROR, e.javaClass.simpleName).apply()
            }
        } else if (UnifiedPush.getSavedDistributor(c) != null) {
            try {
                UnifiedPush.unregister(c)
                UnifiedPush.removeDistributor(c)
            } catch (e: Exception) {
                Log.e(TAG, "UnifiedPush unregister", e)
            }
            prefs(c).edit().remove(UP_ENDPOINT).remove(UP_ERROR).apply()
        }
        if (t == "fcm") {
            Fcm.token(c) { token -> if (token != null) fcmToken(c, token) }
        }
    }

    /**
     * What the web code shows in Settings and sends to the server: `transport` ("fcm",
     * "unifiedpush" or null) with its `token` or `endpoint` and `keys` once known.
     */
    fun state(c: Context): JSONObject {
        val p = prefs(c)
        val s = server(c)
        val t = pick(c, s)
        val o = JSONObject()
        o.put("choice", choice(c))
        o.put("fcmAvailable", Fcm.available(c, s.fcmProject))
        o.put("fcmBuild", Fcm.inBuild)
        val list = JSONArray()
        for (d in distributors(c)) list.put(JSONObject().put("id", d).put("name", label(c, d)))
        o.put("distributors", list)
        when {
            t == "fcm" -> {
                o.put("transport", "fcm")
                p.getString(FCM_TOKEN, null)?.let { o.put("token", it) }
            }
            t != null -> {
                val pkg = t.removePrefix("up:")
                o.put("transport", "unifiedpush")
                o.put("distributor", JSONObject().put("id", pkg).put("name", label(c, pkg)))
                // Cleared when the distributor changes (register), so it's this one's.
                val endpoint = p.getString(UP_ENDPOINT, null)
                if (endpoint != null) {
                    o.put("endpoint", endpoint)
                    o.put("keys", JSONObject().put("p256dh", p.getString(UP_P256DH, "")).put("auth", p.getString(UP_AUTH, "")))
                }
                p.getString(UP_ERROR, null)?.let { o.put("error", it) }
            }
            else -> o.put("transport", JSONObject.NULL)
        }
        p.getString(LAST_WAKE, null)?.let { o.put("lastWake", JSONObject(it)) }
        return o
    }

    /** Settings: "auto", "fcm", "off" or a distributor's package. */
    fun choose(c: Context, choice: String) {
        // The user's pick asks the distributor again, even after it refused.
        prefs(c).edit().putString(CHOICE, choice).remove(UP_ERROR).apply()
        register(c)
    }

    fun upEndpoint(c: Context, url: String, p256dh: String?, auth: String?) {
        val p = prefs(c)
        if (p.getString(UP_ENDPOINT, null) == url && p.getString(UP_P256DH, null) == p256dh) return
        p.edit().putString(UP_ENDPOINT, url).putString(UP_P256DH, p256dh).putString(UP_AUTH, auth).remove(UP_ERROR).apply()
        changed(c)
    }

    fun upFailed(c: Context, reason: String) {
        // The hour [register] waits counts from the refusal, not from the ask (maybe days ago).
        prefs(c).edit().remove(UP_ENDPOINT).putString(UP_ERROR, reason).putLong(UP_TRIED, clock()).apply()
        changed(c)
    }

    fun fcmToken(c: Context, token: String) {
        if (prefs(c).getString(FCM_TOKEN, null) == token) return
        prefs(c).edit().putString(FCM_TOKEN, token).apply()
        changed(c)
    }

    /** A wake arrived: the background run syncs (it does nothing while the app is open). */
    fun received(c: Context, transport: String, urgency: String?) {
        val w = JSONObject().put("at", System.currentTimeMillis()).put("transport", transport)
        if (urgency != null) w.put("urgency", urgency)
        prefs(c).edit().putString(LAST_WAKE, w.toString()).apply()
        BackgroundWork.runSoon(c)
    }

    /** The endpoint or token changed: the server needs the new one. */
    private fun changed(c: Context) {
        if (!NativePlugin.wakeChanged()) BackgroundWork.runSoon(c)
    }

    /** Logged out: the server forgot the session; the registration stays for the next login. */
    fun loggedOut(c: Context) {
        prefs(c).edit().remove(LAST_WAKE).apply()
    }
}
