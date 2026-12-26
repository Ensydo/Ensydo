package com.ensydo.app

import android.Manifest
import android.app.NotificationManager
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.ViewTreeObserver
import android.view.inputmethod.InputMethodManager
import com.ensydo.shared.Installer
import com.ensydo.shared.Vault
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import org.json.JSONException
import org.json.JSONObject

/**
 * The app's side of the native parts (apps/web src/lib/native/bridge.ts): it writes the snapshot,
 * applies the queue, asks for the notification permission, and hears when a notification, the
 * widget or quick add wants something shown. The background page uses BackgroundRunner.Bridge.
 */
@CapacitorPlugin(
    name = "Native",
    permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "display")],
)
class NativePlugin : Plugin() {

    private var pendingOpen: JSObject? = null

    override fun load() {
        instance = this
        Reminders.channels(context)
        // Off the main thread: this runs in MainActivity.onCreate, before the WebView's navigation,
        // and refresh opens the snapshot and the reminders through the Keystore several times
        // (Vault), which a hardware Keystore (the S23's) makes slow (NyeOW4tD). Both run on other
        // threads anyway (setSnapshot on the plugin thread, ReminderReceiver, BackgroundWork).
        val c = context.applicationContext
        Thread({
            BackgroundWork.schedule(c)
            Store.refresh(c)
        }, "Store refresh").start()
        receive(activity.intent, false)
        ImeMotion.install(bridge.webView) { notifyListeners("ime", it) }
        // A pending Play payment that went through while the app runs (Billing.kt): sent on now.
        Billing.onUpdate = { notifyListeners("billing", JSObject.fromJSONObject(it)) }
    }

    /** Capacitor's own paths (files, content) are for the page to fetch, never a page to go to. */
    override fun shouldOverrideLoad(url: Uri): Boolean? = if (url.path?.startsWith("/_capacitor_") == true) true else null

    override fun handleOnDestroy() {
        if (instance === this) instance = null
        Billing.onUpdate = null
    }

    override fun handleOnNewIntent(intent: Intent) {
        super.handleOnNewIntent(intent)
        receive(intent, true)
    }

    override fun handleOnResume() {
        super.handleOnResume()
        // Actions queued while the app was away: the web code applies them now.
        if (Store.queue(context).length() > 0) notifyListeners("queued", JSObject())
    }

    private fun receive(intent: Intent?, notify: Boolean) {
        if (intent == null) return
        pendingOpen = MainActivity.openRequest(intent) ?: return
        if (notify) notifyListeners("open", JSObject())
    }

    /**
     * Vault.seal: `{ plain }` in, `{ sealed }` out. On Vault's own threads (Vault.calls), with the
     * call's timing for the start's span (timed).
     */
    @PluginMethod
    fun vaultSeal(call: PluginCall) = timed(call) { answer ->
        try {
            val sealed = Vault.seal(call.getString("plain", "")!!)
            call.resolve(answer().put("sealed", sealed))
        } catch (e: Exception) {
            call.reject("can't seal", e)
        }
    }

    /** Vault.open: `{ sealed }` in, `{ plain }` out, or `{ gone: true }` when this phone can't. */
    @PluginMethod
    fun vaultOpen(call: PluginCall) = timed(call) { answer ->
        try {
            val plain = Vault.open(call.getString("sealed", "")!!)
            call.resolve(answer().put("plain", plain))
        } catch (_: Vault.Gone) {
            call.resolve(answer().put("gone", true))
        } catch (e: Exception) {
            call.reject("can't open", e)
        }
    }

    /**
     * Runs a Keystore call on Vault.calls. `answer()` gives the reply with content-free timing
     * (NyeOW4tD; vault-timing.ts): `wait`, ms from the page's call (its `t`, wall clock) until
     * Capacitor's plugin thread took it; `pool`, from there until it ran on Vault.calls; `ms`, the
     * call itself; `warm`, how long Vault.warm took (-1: not done yet).
     */
    private fun timed(call: PluginCall, run: (answer: () -> JSObject) -> Unit) {
        val sent = call.data.optLong("t", 0L)
        val got = System.currentTimeMillis()
        Vault.calls.execute {
            val began = System.currentTimeMillis()
            val warm = Vault.warmMs
            run {
                JSObject().apply {
                    if (sent > 0) put("wait", got - sent)
                    put("pool", began - got)
                    put("ms", System.currentTimeMillis() - began)
                    put("warm", warm)
                }
            }
        }
    }

    /**
     * When this process and the activity started, as wall-clock ms (the page's
     * performance.timeOrigin is one too), and Vault.warm's ms: the native part of a start, before
     * the WebView's navigation, for the "app start" span (NyeOW4tD). Asked once it's painted.
     */
    @PluginMethod
    fun startTimes(call: PluginCall) {
        val sinceBoot = android.os.SystemClock.elapsedRealtime()
        val started = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            android.os.Process.getStartRequestedElapsedRealtime()
        } else {
            android.os.Process.getStartElapsedRealtime()
        }
        call.resolve(
            JSObject()
                .put("process", System.currentTimeMillis() - (sinceBoot - started))
                .put("activity", MainActivity.createdAt)
                .put("warm", Vault.warmMs),
        )
    }

    /** `{ url }`: the server the login and unlock screens are for, which autofill hears (EnsydoWebView). */
    @PluginMethod
    fun autofillDomain(call: PluginCall) {
        AutofillDomain.set(context, call.getString("url"))
        call.resolve()
    }

    /**
     * `{ color }` ("#rrggbb"): the page's background, which the window takes too. The keyboard
     * makes the page shorter at once as it starts to rise (Capacitor's SystemBars pads the window
     * for it), so until it's up the window shows below the page: AppCompat's grey in dark mode, a
     * band over the bottom of the screen for a few frames (YHRwKuaI). Kept against Capacitor's
     * SystemBars, which puts the theme's colour back (PageColor; apps/android/test/window-color.ts).
     */
    @PluginMethod
    fun windowColor(call: PluginCall) {
        val color = try {
            Color.parseColor(call.getString("color"))
        } catch (e: Exception) {
            return call.reject("not a color")
        }
        activity.runOnUiThread {
            val window = activity.window
            val page = window.decorView.background as? PageColor
                ?: PageColor().also { window.setBackgroundDrawable(it) }
            page.paint(color)
            call.resolve()
        }
    }

    /** `{ on }`: the keyboard overlays the page instead of shrinking it (ImeMotion.hold). */
    @PluginMethod
    fun keyboardOverlay(call: PluginCall) {
        val on = call.getBoolean("on", false) == true
        activity.runOnUiThread {
            ImeMotion.hold(bridge.webView, on)
            call.resolve()
        }
    }

    /** What a notification, the widget or quick add asked to show since the last call. */
    @PluginMethod
    fun takeOpen(call: PluginCall) {
        val r = JSObject()
        pendingOpen?.let { r.put("open", it) }
        pendingOpen = null
        call.resolve(r)
    }

    @PluginMethod
    fun notifyActivity(call: PluginCall) {
        ActivityNotice.show(
            context,
            call.getString("key", "activity")!!,
            call.getString("title", "")!!,
            call.getString("body", ""),
            call.getString("itemId"),
            call.getString("seen"),
            call.getBoolean("quiet", false)!!,
        )
        call.resolve()
    }

    /** Removes activity notices seen on another device. */
    @PluginMethod
    fun cancelActivity(call: PluginCall) {
        val keys = call.getArray("keys", JSArray()) ?: JSArray()
        ActivityNotice.cancel(context, (0 until keys.length()).map { keys.optString(it) })
        call.resolve()
    }

    /**
     * Raises the keyboard for what's focused in the page (a new task's title, from a launcher
     * shortcut): Android doesn't for a focus without a tap, nor before the window has focus back.
     */
    @PluginMethod
    fun showKeyboard(call: PluginCall) {
        val web = bridge.webView
        web.post {
            val show = Runnable {
                web.requestFocus()
                context.getSystemService(InputMethodManager::class.java).showSoftInput(web, InputMethodManager.SHOW_IMPLICIT)
            }
            if (web.hasWindowFocus()) {
                show.run()
            } else {
                web.viewTreeObserver.addOnWindowFocusChangeListener(
                    object : ViewTreeObserver.OnWindowFocusChangeListener {
                        override fun onWindowFocusChanged(focused: Boolean) {
                            if (!focused) return
                            web.viewTreeObserver.removeOnWindowFocusChangeListener(this)
                            web.post(show)
                        }
                    }
                )
            }
        }
        call.resolve()
    }

    @PluginMethod
    fun setSnapshot(call: PluginCall) {
        try {
            Store.setSnapshot(context, call.getString("json", "{}")!!)
            // The app runs logged in: whatever the background run found, the user sees the app now.
            Watchdog.signedOut(context, false)
            call.resolve()
        } catch (e: JSONException) {
            call.reject("bad snapshot", e)
        }
    }

    @PluginMethod
    fun queue(call: PluginCall) {
        val r = JSObject()
        try {
            r.put("entries", JSArray(Store.queue(context).toString()))
        } catch (_: JSONException) {
            r.put("entries", JSArray())
        }
        call.resolve(r)
    }

    @PluginMethod
    fun ack(call: PluginCall) {
        Store.ack(context, call.getArray("qids", JSArray()) ?: JSArray())
        call.resolve()
    }

    @PluginMethod
    fun displayed(call: PluginCall) {
        val r = JSObject()
        try {
            r.put("ids", JSArray(Reminders.displayed(context).toString()))
        } catch (_: JSONException) {
            r.put("ids", JSArray())
        }
        call.resolve(r)
    }

    @PluginMethod
    fun retract(call: PluginCall) {
        NativeApi.retract(context, (call.getArray("ids", JSArray()) ?: JSArray()).toString())
        call.resolve()
    }

    @PluginMethod
    fun loggedOut(call: PluginCall) {
        Store.clear(context)
        Push.loggedOut(context)
        call.resolve()
    }

    /** Instant sync (Push.kt): registers for wakes as the server allows, returns what to send it. */
    @PluginMethod
    fun wake(call: PluginCall) {
        try {
            call.resolve(JSObject.fromJSONObject(Push.wake(context, call.getString("vapidKey"), call.getString("fcmProject"))))
        } catch (e: JSONException) {
            call.reject("wake failed", e)
        }
    }

    /** Settings: how to get wakes ("auto", "fcm", "off", or a UnifiedPush distributor's package). */
    @PluginMethod
    fun chooseWake(call: PluginCall) {
        Push.choose(context, call.getString("choice", "auto")!!)
        try {
            call.resolve(JSObject.fromJSONObject(Push.state(context)))
        } catch (e: JSONException) {
            call.reject("wake failed", e)
        }
    }

    @PluginMethod
    fun status(call: PluginCall) {
        try {
            val s = NativeApi.status(context)
            s.put("permission", getPermissionState("display").toString())
            call.resolve(JSObject.fromJSONObject(s))
        } catch (e: JSONException) {
            call.reject("status failed", e)
        }
    }

    @PluginMethod
    fun testReminder(call: PluginCall) {
        Reminders.test(context)
        call.resolve()
    }

    @PluginMethod
    fun setQuickAddNotification(call: PluginCall) {
        QuickAdd.setNotification(context, call.getBoolean("on", false)!!)
        call.resolve()
    }

    /** Asks for the notification permission (Android 13+), once Android allows asking. */
    @PluginMethod
    fun requestPermission(call: PluginCall) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("display") == PermissionState.GRANTED) {
            permissionResult(call)
            return
        }
        requestPermissionForAlias("display", call, "permissionResult")
    }

    @PermissionCallback
    private fun permissionResult(call: PluginCall) {
        val r = JSObject()
        r.put("granted", context.getSystemService(NotificationManager::class.java).areNotificationsEnabled())
        call.resolve(r)
    }

    /**
     * The store review prompt's native facts (bridge.ts `reviewInfo`): `playBuild` (the Play
     * flavor), `fromPlay` (Play installed it), `installedAt` (ms, first install).
     */
    @PluginMethod
    fun reviewInfo(call: PluginCall) {
        call.resolve(
            JSObject()
                .put("playBuild", Review.BUILD)
                .put("fromPlay", Installer.fromPlay(context))
                .put("installedAt", Installer.installedAt(context)),
        )
    }

    /**
     * Play's install referrer (InstallReferrer.kt, vRcXnnYn): `{ referrer }`, the raw string or null
     * (F-Droid build, sideloaded, not known).
     */
    @PluginMethod
    fun installReferrer(call: PluginCall) {
        InstallReferrer.get(context) { r -> call.resolve(JSObject().put("referrer", r ?: JSONObject.NULL)) }
    }

    /** Asks Play for its review card (Review.kt): `{ result }` "launched", "unavailable" or "failed". */
    @PluginMethod
    fun askReview(call: PluginCall) {
        activity.runOnUiThread {
            Review.ask(activity) { call.resolve(JSObject().put("result", it)) }
        }
    }

    /** A new version on Google Play (PlayUpdate.kt): `{ state, versionCode?, immediate? }`. */
    @PluginMethod
    fun playUpdateInfo(call: PluginCall) {
        PlayUpdate.info(context) { call.resolve(JSObject.fromJSONObject(it)) }
    }

    /** Play's immediate update screen (PlayUpdate.kt): `{ result }` "started", "none", "unavailable" or "failed". */
    @PluginMethod
    fun startPlayUpdate(call: PluginCall) {
        activity.runOnUiThread {
            PlayUpdate.start(activity) { call.resolve(JSObject().put("result", it)) }
        }
    }

    /**
     * Ensydo Sync in the Play build (Billing.kt, H4wPz55r): `{ products }` (`ids`: Play product
     * IDs) with every offer's localized prices; `{ error }` when Play can't say. The F-Droid build
     * answers "unavailable".
     */
    @PluginMethod
    fun billingProducts(call: PluginCall) {
        val ids = call.getArray("ids")?.toList<String>().orEmpty()
        Billing.products(context, ids) { call.resolve(JSObject.fromJSONObject(it)) }
    }

    /** Play's purchase sheet (Billing.buy): `{ result, purchases, error? }` once it closes. */
    @PluginMethod
    fun billingBuy(call: PluginCall) {
        val product = call.getString("product")
        val basePlan = call.getString("basePlan")
        val account = call.getString("accountId")
        if (product == null || basePlan == null || account == null) return call.reject("missing")
        Billing.buy(
            activity,
            product,
            basePlan,
            call.getString("offerId"),
            account,
            call.getString("oldToken"),
        ) { call.resolve(JSObject.fromJSONObject(it)) }
    }

    /** The subscriptions this Google account holds here (Billing.purchases): `{ purchases }`. */
    @PluginMethod
    fun billingPurchases(call: PluginCall) {
        Billing.purchases(context) { call.resolve(JSObject.fromJSONObject(it)) }
    }

    /** Settings › About's "Rate on Google Play": the app's page in the Play Store (or the browser). */
    @PluginMethod
    fun openStore(call: PluginCall) {
        for (i in Installer.storePage(context.packageName)) {
            try {
                activity.startActivity(i)
                return call.resolve()
            } catch (_: Exception) {
                // No Play Store app: the next one
            }
        }
        call.reject("no store")
    }

    /** Opens the system screen to fix what the health check found. */
    @PluginMethod
    fun openSettings(call: PluginCall) {
        val what = call.getString("what", "notifications")
        val pkg = context.packageName
        val i = when {
            what == "exactAlarms" && Build.VERSION.SDK_INT >= 31 -> Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:$pkg"))
            what == "unused" && Build.VERSION.SDK_INT >= 30 -> Intent(Intent.ACTION_AUTO_REVOKE_PERMISSIONS, Uri.parse("package:$pkg"))
            what == "battery" -> Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
            Build.VERSION.SDK_INT >= 26 -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg)
            else -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pkg"))
        }
        try {
            activity.startActivity(i)
        } catch (_: Exception) {
            activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pkg")))
        }
        call.resolve()
    }

    companion object {
        @Volatile
        private var instance: NativePlugin? = null

        /** Something was queued while the app runs. */
        fun queued() {
            instance?.notifyListeners("queued", JSObject())
        }

        /** A new wake endpoint or token: the app sends it if it's in front (else the background run). */
        fun wakeChanged(): Boolean {
            val i = instance ?: return false
            if (!MainActivity.inForeground()) return false
            i.notifyListeners("wake", JSObject())
            return true
        }
    }
}
