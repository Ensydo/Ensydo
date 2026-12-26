package com.ensydo.nativeapp.push

import android.content.Context
import android.content.pm.PackageManager
import android.util.Log
import androidx.annotation.VisibleForTesting
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.Http
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.reminders.BackgroundSync
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.DevSwitches
import org.json.JSONObject
import org.unifiedpush.android.connector.UnifiedPush

/**
 * Instant sync (reminders.push-choice, a1jkqT0O; the Capacitor app's Push.kt and the web's
 * native/wake.ts in one): the server wakes this app when the user's data changed elsewhere (a
 * push of `{"t":"wake"}`, no content), and the wake starts the background sync at once
 * ([BackgroundSync.runSoon]) instead of within 15 minutes.
 *
 * Transports, as the user picked in Settings or Automatic's: FCM where the Play build can use it
 * ([Fcm]), else the only UnifiedPush distributor installed, else none (the 15-minute background
 * sync only). FCM comes with the switch: the Firebase project knows only com.ensydo.app, so under
 * this app's own ID, and in the F-Droid build, `fcm` is never offered.
 *
 * The choice is this device's (kept here, never synced: the web keeps it in the phone's
 * preferences too). [sync] keeps the server's subscription for this session (`PUT` / `DELETE
 * /api/push/wake`) in step with what the distributor gave, as wake.ts does: after the app's first
 * sync, in every background run, and when the endpoint changes. On with the background sync it
 * starts ([DevSwitches.BackgroundSync], on unless turned off in Developer): off, nothing
 * registers and what was registered is let go. One at a time (the app's and a background run's may meet).
 */
object Wake {
    private const val TAG = "EnsydoWake"
    private const val PREFS = "ensydo-wake"

    /** The transport and the choice that is FCM; any other transport is a distributor's package. */
    private const val FCM = "fcm"

    /** The user's choice: "auto", "fcm", "off", or a distributor's package. */
    private const val CHOICE = "choice"
    private const val VAPID = "vapid"
    private const val FCM_PROJECT = "fcmProject"
    private const val FCM_TOKEN = "fcmToken"
    /** A token let go that Google wasn't told of yet (offline): [forgotten] tries again. */
    private const val FCM_FORGET = "fcmForget"
    private const val UP_ENDPOINT = "upEndpoint"
    private const val UP_P256DH = "upP256dh"
    private const val UP_AUTH = "upAuth"
    private const val UP_ERROR = "upError"
    private const val UP_VAPID = "upVapid"

    /** The distributor Automatic used last: kept here, as letting a registration go also forgets the connector's. */
    private const val UP_AUTO = "upAuto"

    /** When the distributor was last asked for an endpoint, or refused it ([register]). */
    private const val UP_TRIED = "upTried"

    /**
     * Without an endpoint (asked, refused, or UNREGISTERED: the user, or the distributor reset or
     * updated), the distributor is asked again by itself at most this often; at once on the user's
     * pick or the switch flipped. A refusal starts a run whose [sync] comes back to [register]:
     * without this it would ask, be refused and start a run without end.
     */
    private const val UP_RETRY_MS = 3_600_000L

    /** The subscription last sent to the server from this device (JSON). */
    private const val SENT = "sent"
    private const val LAST_WAKE = "lastWake"

    /** The developer switch as [switched] last saw it. */
    private const val ON = "on"

    /** What the server can wake with (GET /api/push/wake), and this session's transport there. */
    data class Info(val vapidKey: String?, val fcmProject: String?, val transport: String?)

    /** The server's wake API for one session (a test passes a fake). Each throws when it failed. */
    interface Api {
        /** null: a server from before instant sync (404). */
        fun info(): Info?

        fun put(subscription: JSONObject)

        fun delete()
    }

    /** UnifiedPush's connector (a test passes a fake). */
    interface Distributors {
        /** Installed, not this app. */
        fun all(c: Context): List<String>

        fun saved(c: Context): String?

        fun save(c: Context, pkg: String)

        /** Asks the saved distributor for an endpoint: it comes to [UnifiedPushService.onNewEndpoint]. */
        fun register(c: Context, vapid: String?)

        /** Lets the saved distributor go. */
        fun unregister(c: Context)

        fun label(c: Context, pkg: String): String
    }

    /** Firebase Cloud Messaging: [Fcm], the Play build's or the F-Droid build's empty one (a test passes a fake). */
    interface Google {
        /** Whether this build can get wakes a server sends through Firebase [project], on this phone. */
        fun available(c: Context, project: String?): Boolean

        /** This phone's token, or null when Google gave none; on any thread. */
        fun token(c: Context, done: (String?) -> Unit)

        /** Makes the token invalid, so the next is a new one. Waits for Google (a few seconds at most): off the main thread. */
        fun forget(c: Context)
    }

    @VisibleForTesting
    @Volatile
    var google: Google = Fcm

    @VisibleForTesting
    @Volatile
    var api: (Session) -> Api = { HttpApi(Http(it.server, it.token)) }

    @VisibleForTesting
    @Volatile
    var up: Distributors = Connector

    /** Starts the background sync now (a test counts). */
    @VisibleForTesting
    @Volatile
    var soon: (Context) -> Unit = BackgroundSync::runSoon

    /** The session kept on this device, for [state] (a test sets its own). */
    @VisibleForTesting
    @Volatile
    var session: (Context) -> Session? = { DeviceKeys(it).session() }

    /** The time (a test moves it). */
    @VisibleForTesting
    @Volatile
    var clock: () -> Long = System::currentTimeMillis

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun on(c: Context) = DevStore.onNow(c, DevSwitches.BackgroundSync)

    /** Whether this app asked the saved distributor itself: it may be the Capacitor app's, before the native app as its update has the switch on. */
    private fun ours(c: Context) = prefs(c).contains(UP_TRIED)

    private fun choice(c: Context) = prefs(c).getString(CHOICE, "auto")!!

    private fun distributors(c: Context): List<String> = try {
        up.all(c).filter { it != c.packageName }
    } catch (e: Exception) {
        Log.w(TAG, "distributors: ${e::class.simpleName}")
        emptyList()
    }

    private fun fcmAvailable(c: Context) = google.available(c, prefs(c).getString(FCM_PROJECT, null))

    /** [FCM] or the distributor to use now, or null (none, off, the switch off, signed out or a local profile: no server to wake it). */
    private fun pick(c: Context, s: Session?): String? {
        if (!on(c) || s == null || s.local) return null
        val all = distributors(c)
        return when (val ch = choice(c)) {
            "off" -> null
            "auto", FCM -> auto(c, all)
            // A distributor picked once and since removed: Automatic's, as Settings shows it.
            else -> ch.takeIf { it in all } ?: auto(c, all)
        }
    }

    /**
     * Automatic: FCM where it works (also for who picked it where it no longer does, as Settings
     * shows it), else the only distributor installed, else the one saved, else the one Automatic used
     * last while it's still installed (one installed alone, then a second: a log-out or a dropped
     * endpoint lets the connector's saved one go, and Automatic would stop).
     */
    private fun auto(c: Context, all: List<String>) = FCM.takeIf { fcmAvailable(c) }
        ?: all.singleOrNull()
        ?: runCatching { up.saved(c) }.getOrNull()?.takeIf { it in all }
        ?: prefs(c).getString(UP_AUTO, null)?.takeIf { it in all }

    /**
     * Lets the registration go (the distributor's, FCM's token), so the next one gets a new endpoint and the old one
     * answers the server 404/410 (which drops it). Off the main thread.
     */
    private fun anew(c: Context) {
        if (runCatching { up.saved(c) }.getOrNull() != null) {
            runCatching { up.unregister(c) }.onFailure { Log.w(TAG, "UnifiedPush unregister: ${it::class.simpleName}") }
        }
        val token = prefs(c).getString(FCM_TOKEN, null) != null
        prefs(c).edit().apply { if (token) putBoolean(FCM_FORGET, true) }
            .remove(UP_ENDPOINT).remove(UP_P256DH).remove(UP_AUTH).remove(UP_ERROR).remove(UP_VAPID).remove(UP_TRIED).remove(FCM_TOKEN).commit()
        forgotten(c)
    }

    /** Makes a token let go invalid at Google; false while it couldn't be (offline): again at the next start, and before a new one. */
    private fun forgotten(c: Context): Boolean {
        if (!prefs(c).getBoolean(FCM_FORGET, false)) return true
        return runCatching { google.forget(c) }
            .onSuccess { prefs(c).edit().remove(FCM_FORGET).commit() }
            .onFailure { Log.w(TAG, "FCM forget: ${it::class.simpleName}") }
            .isSuccess
    }

    /**
     * (Re)registers with the picked transport for [s], or lets go of the one there was. Asks it
     * for an endpoint once (again for another server's key); without one, again only after
     * [UP_RETRY_MS] or when [now] (the user's pick, the switch flipped). Off the main thread.
     */
    @Synchronized
    private fun register(c: Context, s: Session?, now: Boolean = false) {
        OffMain.check("Wake.register")
        val p = prefs(c)
        val pkg = pick(c, s)
        val saved = runCatching { up.saved(c) }.getOrNull()
        if (pkg != null && pkg != FCM) {
            try {
                if (choice(c) == "auto" && p.getString(UP_AUTO, null) != pkg) p.edit().putString(UP_AUTO, pkg).commit()
                if (saved != pkg) {
                    up.save(c, pkg)
                    p.edit().remove(UP_ENDPOINT).remove(UP_ERROR).remove(UP_TRIED).commit()
                }
                // The distributor keeps the registration: again for another server's key, or without
                // an endpoint when it's time (or the user asked).
                val vapid = p.getString(VAPID, null)
                val asked = p.contains(UP_TRIED) && p.getString(UP_VAPID, null) == vapid
                val due = now || clock() - p.getLong(UP_TRIED, 0L) >= UP_RETRY_MS
                if (!asked || p.getString(UP_ENDPOINT, null) == null && due) {
                    p.edit().putString(UP_VAPID, vapid).putLong(UP_TRIED, clock()).apply { if (now) remove(UP_ERROR) }.commit()
                    up.register(c, vapid)
                }
            } catch (e: Exception) {
                Log.w(TAG, "UnifiedPush register: ${e::class.simpleName}")
                p.edit().putString(UP_ERROR, e::class.simpleName).commit()
            }
        } else if (saved != null && (now || on(c) || ours(c))) {
            runCatching { up.unregister(c) }.onFailure { Log.w(TAG, "UnifiedPush unregister: ${it::class.simpleName}") }
            p.edit().remove(UP_ENDPOINT).remove(UP_ERROR).remove(UP_VAPID).remove(UP_TRIED).commit()
        }
        // Every time: Google keeps the token and gives the same one, or a new one it changed to.
        if (pkg == FCM && forgotten(c)) google.token(c) { token -> if (token != null) fcmToken(c, token) }
    }

    /** What Settings shows; null while the switch is off, signed out or for a local profile. Off the main thread. */
    fun state(c: Context): WakeState? {
        OffMain.check("Wake.state")
        return state(c, session(c))
    }

    private fun state(c: Context, s: Session?): WakeState? {
        if (!on(c) || s == null || s.local) return null
        val p = prefs(c)
        val pkg = pick(c, s)
        val names = distributors(c).map { Distributor(it, label(c, it)) }
        val up = pkg?.takeIf { it != FCM }
        val endpoint = p.getString(UP_ENDPOINT, null).takeIf { up != null }
        return WakeState(
            choice = choice(c),
            transport = if (up != null) "unifiedpush" else pkg,
            token = p.getString(FCM_TOKEN, null).takeIf { pkg == FCM },
            distributor = up?.let { Distributor(it, label(c, it)) },
            endpoint = endpoint,
            p256dh = p.getString(UP_P256DH, null).takeIf { endpoint != null },
            auth = p.getString(UP_AUTH, null).takeIf { endpoint != null },
            error = p.getString(UP_ERROR, null).takeIf { up != null },
            distributors = names,
            fcmAvailable = fcmAvailable(c),
            lastWake = p.getString(LAST_WAKE, null)?.let { runCatching { LastWake.parse(JSONObject(it)) }.getOrNull() },
        )
    }

    private fun label(c: Context, pkg: String) = runCatching { up.label(c, pkg) }.getOrDefault(pkg)

    /**
     * Keeps the server's subscription for [s] as this device's registration is (wake.ts
     * `syncWake`): sent when it differs from what was sent last or the server lost it, taken away
     * when there's none (off, the switch off); left as it is while a distributor is still
     * registering. Network: off the main thread. False when it couldn't reach the server.
     * A session no longer kept here (logged out, or another account since [s] was read) asks
     * nothing: a late run must not put the old session's subscription back.
     */
    @Synchronized
    fun sync(c: Context, s: Session): Boolean {
        if (!s.local && !kept(c, s)) return true
        return sync(c, s, now = false)
    }

    /** [s] is still the session kept on this device (the same server and token). */
    private fun kept(c: Context, s: Session): Boolean = session(c)?.let { it.server == s.server && it.token == s.token } == true

    @Synchronized
    private fun sync(c: Context, s: Session, now: Boolean): Boolean {
        OffMain.check("Wake.sync")
        // No server to wake a local profile: what may be registered goes.
        if (s.local) return true.also { register(c, s) }
        // Off, and nothing registered or sent to let go of: no request.
        if (!on(c) && prefs(c).getString(SENT, null) == null && (!ours(c) || runCatching { up.saved(c) }.getOrNull() == null)) return true
        return try {
            val a = api(s)
            // A server from before instant sync: the 15-minute background sync only.
            val info = a.info() ?: return true
            val p = prefs(c)
            // Another server's key: the endpoint the distributor gave for the old one isn't sent to it.
            val keyChanged = p.getString(VAPID, null) != info.vapidKey
            p.edit().putString(VAPID, info.vapidKey).putString(FCM_PROJECT, info.fcmProject).apply { if (keyChanged) remove(UP_ENDPOINT).remove(UP_P256DH).remove(UP_AUTH) }.commit()
            // Sent, and the server has none: a push service called it gone (404/410). Sending the
            // same endpoint or token again would only be dropped again: a new one is asked for.
            val dropped = on(c) && p.getString(SENT, null) != null && info.transport == null
            if (dropped) {
                anew(c)
                p.edit().remove(SENT).commit()
            }
            register(c, s, now || dropped)
            val st = state(c, s)
            val sub = st?.subscription()
            val want = sub?.toString()
            // Unchanged, and the server still has it (it drops one a push service calls gone).
            if (want == p.getString(SENT, null) && sub?.optString("transport") == info.transport) return true
            // Registering, not done yet: what the server has stays until the endpoint is known.
            if (sub == null && st?.transport != null) return true
            if (sub != null) a.put(sub) else a.delete()
            p.edit().apply { if (want != null) putString(SENT, want) else remove(SENT) }.commit()
            true
        } catch (e: Exception) {
            Log.w(TAG, "wake subscription: ${e::class.simpleName}")
            false
        }
    }

    /**
     * The developer switch as the app starts or it's flipped: on a change, registers or lets go,
     * and tells the server ([session]: the one kept here, read only then). Also tries again to let an
     * old token go ([forgotten]). Off the main thread.
     */
    @Synchronized
    fun switched(c: Context, session: () -> Session?) {
        OffMain.check("Wake.switched")
        forgotten(c)
        val on = on(c)
        val p = prefs(c)
        if (p.contains(ON) && p.getBoolean(ON, false) == on) return
        val first = !p.contains(ON)
        p.edit().putBoolean(ON, on).commit()
        // Never on: nothing of this app's to let go. A registration there is the Capacitor app's, which it needs if it comes back.
        if (first && !on && !ours(c)) return
        val s = session()
        if (s != null && !s.local) sync(c, s, now = true) else register(c, s)
    }

    /** Settings: "auto", "fcm", "off" or a distributor's package; then the server is told. Off the main thread. */
    @Synchronized
    fun choose(c: Context, choice: String, s: Session?) {
        OffMain.check("Wake.choose")
        prefs(c).edit().putString(CHOICE, choice).commit()
        register(c, s, now = true)
        if (s != null && !s.local) sync(c, s)
    }

    /** The distributor's endpoint (UnifiedPushService): a new one goes to the server from a background run. */
    fun upEndpoint(c: Context, url: String, p256dh: String?, auth: String?) {
        val p = prefs(c)
        if (p.getString(UP_ENDPOINT, null) == url && p.getString(UP_P256DH, null) == p256dh && p.getString(UP_AUTH, null) == auth) return
        p.edit().putString(UP_ENDPOINT, url).putString(UP_P256DH, p256dh).putString(UP_AUTH, auth).remove(UP_ERROR).apply()
        soon(c)
    }

    /** FCM's token (asked for, or changed by Google: FcmService): a new one goes to the server from a background run. */
    fun fcmToken(c: Context, token: String) {
        val p = prefs(c)
        if (p.getString(FCM_TOKEN, null) == token) return
        p.edit().putString(FCM_TOKEN, token).apply()
        soon(c)
    }

    /**
     * The distributor refused or dropped the registration: shown in Settings, asked again an hour
     * on ([register]). A run only when the server has a subscription from here to keep in step.
     */
    fun upFailed(c: Context, reason: String) {
        val p = prefs(c)
        p.edit().remove(UP_ENDPOINT).putString(UP_ERROR, reason).putLong(UP_TRIED, clock()).apply()
        if (p.getString(SENT, null) != null) soon(c)
    }

    /**
     * A wake arrived: noted for Settings and the background sync started, unless the app is on
     * screen: its event stream brings the change (as the Capacitor app's run does nothing then).
     * Nothing else on the receiver's thread (the preference is written in the background, the
     * work only enqueued).
     */
    fun received(c: Context, transport: String, urgency: String?) {
        val w = JSONObject().put("at", System.currentTimeMillis()).put("transport", transport)
        if (urgency != null) w.put("urgency", urgency)
        prefs(c).edit().putString(LAST_WAKE, w.toString()).apply()
        if (ReminderActions.live?.shown() == true) return
        soon(c)
    }

    /**
     * Logging out: the server's subscription for [s], if one was sent, is taken away while the
     * session still holds (the server drops it with the session too, so a failure here costs
     * nothing: [loggedOut] follows). Off the main thread.
     */
    @Synchronized
    fun unsubscribe(c: Context, s: Session) {
        OffMain.check("Wake.unsubscribe")
        if (s.local || prefs(c).getString(SENT, null) == null) return
        runCatching { api(s).delete() }.onFailure { Log.w(TAG, "wake unsubscribe: ${it::class.simpleName}") }
        prefs(c).edit().remove(SENT).commit()
    }

    /**
     * Signed out: the registration (the distributor's, FCM's token) goes too, so the old account's subscription,
     * if the server kept it (logged out offline), wakes nothing: its endpoint answers 404/410 and
     * the server drops it. The next account registers anew. Off the main thread.
     */
    @Synchronized
    fun loggedOut(c: Context) {
        OffMain.check("Wake.loggedOut")
        anew(c)
        prefs(c).edit().remove(SENT).remove(LAST_WAKE).remove(VAPID).remove(FCM_PROJECT).commit()
    }

    /** GET/PUT/DELETE /api/push/wake with the session's token. */
    private class HttpApi(private val h: Http) : Api {
        override fun info(): Info? {
            val r = h.send("GET", "/push/wake")
            if (r.status == 404) return null
            check(r.status in 200..299) { "wake info: ${r.status}" }
            val o = JSONObject(r.text)
            fun opt(k: String) = if (o.isNull(k)) null else o.optString(k).ifEmpty { null }
            return Info(opt("vapidKey"), opt("fcmProject"), opt("transport"))
        }

        override fun put(subscription: JSONObject) {
            val r = h.json("PUT", "/push/wake", subscription.toString())
            check(r.status in 200..299) { "wake subscription: ${r.status}" }
        }

        override fun delete() {
            val r = h.send("DELETE", "/push/wake")
            check(r.status in 200..299) { "wake unsubscribe: ${r.status}" }
        }
    }

    private object Connector : Distributors {
        override fun all(c: Context): List<String> = UnifiedPush.getDistributors(c)

        override fun saved(c: Context): String? = UnifiedPush.getSavedDistributor(c)

        override fun save(c: Context, pkg: String) = UnifiedPush.saveDistributor(c, pkg)

        override fun register(c: Context, vapid: String?) = UnifiedPush.register(c, messageForDistributor = "Ensydo", vapid = vapid)

        override fun unregister(c: Context) {
            UnifiedPush.unregister(c)
            UnifiedPush.removeDistributor(c)
        }

        override fun label(c: Context, pkg: String): String {
            val pm = c.packageManager
            return pm.getApplicationLabel(pm.getApplicationInfo(pkg, PackageManager.GET_META_DATA)).toString()
        }
    }
}

@Immutable
data class Distributor(val id: String, val name: String)

/** The last wake: when, through what, how urgent (FCM's). */
@Immutable
data class LastWake(val at: Long, val transport: String, val urgency: String?) {
    companion object {
        fun parse(o: JSONObject) = LastWake(o.getLong("at"), o.getString("transport"), o.optString("urgency").ifEmpty { null })
    }
}

/**
 * How updates from other devices arrive on this phone (Settings › Notifications › On this phone):
 * the choice, the transport it gives (`fcm`, `unifiedpush` or null) with its token, or its distributor,
 * endpoint and keys, once known, a registration's error, the distributors installed, the last wake.
 */
@Immutable
data class WakeState(
    val choice: String = "auto",
    val transport: String? = null,
    val token: String? = null,
    val distributor: Distributor? = null,
    val endpoint: String? = null,
    val p256dh: String? = null,
    val auth: String? = null,
    val error: String? = null,
    val distributors: List<Distributor> = emptyList(),
    val fcmAvailable: Boolean = false,
    val lastWake: LastWake? = null,
) {
    /** What the server is sent (wake.ts `wakeSubscription`); null: nothing to wake with (yet). */
    fun subscription(): JSONObject? {
        if (transport == "fcm" && token != null) return JSONObject().put("transport", "fcm").put("token", token)
        if (transport != "unifiedpush" || endpoint == null || p256dh == null || auth == null) return null
        return JSONObject().put("transport", "unifiedpush").put("endpoint", endpoint)
            .put("keys", JSONObject().put("p256dh", p256dh).put("auth", auth))
    }

    /** Ready: the server can wake this phone. */
    val ready: Boolean get() = subscription() != null

    /** What the chooser offers (NativeHealth.svelte `wakeOptions`): Automatic, each distributor, Off. */
    val options: List<String> get() = listOf("auto") + (if (fcmAvailable) listOf("fcm") else emptyList()) + distributors.map { it.id } + "off"
}
