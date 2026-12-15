package com.ensydo.app

import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import com.ensydo.shared.Vault
import java.io.InputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Runs the web code without the app: an off-screen WebView at https://localhost (the app's
 * origin, so it shares the app's IndexedDB and localStorage: the token, the sealed key (both
 * wrapped by Vault), the local data) loads /background from the APK's own web code, which applies
 * the queue, syncs and writes the snapshot (apps/web
 * src/lib/native/background.ts), then says it's finished. Our crypto, merge and sync are
 * JavaScript, so this is the only way to change a task from native code.
 */
object BackgroundRunner {

    private const val TAG = "EnsydoBackground"
    private val LOCK = Any()

    /** Runs once and waits for it (on a worker thread). One run at a time. */
    fun run(c: Context, timeoutMs: Long) {
        synchronized(LOCK) {
            val finished = CountDownLatch(1)
            val view = AtomicReference<WebView?>()
            val main = Handler(Looper.getMainLooper())
            val began = System.currentTimeMillis()
            main.post {
                try {
                    view.set(create(c, finished))
                } catch (e: Exception) {
                    // No WebView (being updated, disabled): try again next time.
                    Log.e(TAG, "can't create a WebView", e)
                    lastRun(c, began, "no webview")
                    finished.countDown()
                }
            }
            val done = try {
                finished.await(timeoutMs, TimeUnit.MILLISECONDS)
            } catch (_: InterruptedException) {
                false
            }
            if (!done) lastRun(c, began, "timeout")
            main.post {
                view.get()?.let {
                    it.stopLoading()
                    it.destroy()
                }
            }
        }
    }

    fun lastRun(c: Context, began: Long, result: String) {
        val r = JSONObject().put("at", began).put("ms", System.currentTimeMillis() - began).put("result", result)
        Store.prefs(c).edit().putString("lastRun", r.toString()).apply()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun create(c: Context, finished: CountDownLatch): WebView {
        // Debug builds: inspectable like the app's own WebView (chrome://inspect, CDP).
        val debug = (c.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        if (debug) WebView.setWebContentsDebuggingEnabled(true)
        val w = WebView(c)
        if (debug) {
            // Its console in logcat (tag EnsydoBackground).
            w.webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                    Log.i(TAG, "${m.messageLevel()}: ${m.message()} (${m.sourceId()}:${m.lineNumber()})")
                    return true
                }
            }
        }
        w.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
        }
        w.addJavascriptInterface(Bridge(c, finished, System.currentTimeMillis()), "EnsydoNative")
        w.webViewClient = Files(c)
        w.loadUrl("https://localhost/background")
        return w
    }

    /** What the background page may call (window.EnsydoNative); see NativeApi. */
    class Bridge(private val c: Context, private val finished: CountDownLatch, private val began: Long) {

        @JavascriptInterface
        fun setSnapshot(json: String) {
            try {
                Store.setSnapshot(c, json)
            } catch (e: JSONException) {
                Log.e(TAG, "bad snapshot", e)
            }
        }

        @JavascriptInterface
        fun queue(): String = Store.queue(c).toString()

        @JavascriptInterface
        fun ack(qids: String) {
            try {
                Store.ack(c, JSONArray(qids))
            } catch (e: JSONException) {
                Log.e(TAG, "bad ack", e)
            }
        }

        @JavascriptInterface
        fun displayed(): String = Reminders.displayed(c).toString()

        @JavascriptInterface
        fun retract(ids: String) {
            NativeApi.retract(c, ids)
        }

        @JavascriptInterface
        fun notifyActivity(json: String) {
            try {
                val o = JSONObject(json)
                val item = o.optString("itemId", "")
                val seen = o.optString("seen", "")
                ActivityNotice.show(c, o.optString("key", "activity"), o.optString("title"), o.optString("body"), item.ifEmpty { null }, seen.ifEmpty { null }, o.optBoolean("quiet", false))
            } catch (e: JSONException) {
                Log.e(TAG, "bad activity", e)
            }
        }

        /** JSON array of keys: activity notices seen on another device */
        @JavascriptInterface
        fun cancelActivity(keys: String) {
            try {
                val a = JSONArray(keys)
                ActivityNotice.cancel(c, (0 until a.length()).map { a.optString(it) })
            } catch (e: JSONException) {
                Log.e(TAG, "bad keys", e)
            }
        }

        /** Whether the server refused the session (Watchdog tells the user once). */
        @JavascriptInterface
        fun signedOut(out: Boolean) {
            Watchdog.signedOut(c, out)
        }

        @JavascriptInterface
        fun loggedOut() {
            Store.clear(c)
            Push.loggedOut(c)
        }

        /** JSON `{ vapidKey, fcmProject }` in, Push.state out (NativePlugin.wake). */
        @JavascriptInterface
        fun wake(json: String): String =
            try {
                val o = JSONObject(json)
                Push.wake(c, o.optString("vapidKey").ifEmpty { null }, o.optString("fcmProject").ifEmpty { null }).toString()
            } catch (e: JSONException) {
                Log.e(TAG, "bad wake", e)
                "{}"
            }

        /** Vault.seal; "" if it fails. */
        @JavascriptInterface
        fun vaultSeal(plain: String): String =
            try {
                Vault.seal(plain)
            } catch (e: Exception) {
                Log.e(TAG, "can't seal", e)
                ""
            }

        /** Vault.open: JSON `{ plain }`, `{ gone: true }` or `{ error }`. */
        @JavascriptInterface
        fun vaultOpen(sealed: String): String =
            try {
                JSONObject().put("plain", Vault.open(sealed)).toString()
            } catch (_: Vault.Gone) {
                JSONObject().put("gone", true).toString()
            } catch (e: Exception) {
                Log.e(TAG, "can't open", e)
                JSONObject().put("error", e.toString()).toString()
            }

        @JavascriptInterface
        fun finish(result: String) {
            lastRun(c, began, result)
            finished.countDown()
        }
    }

    /**
     * Serves https://localhost from the APK's own web code (assets/public): Capacitor's own local
     * server isn't there without a Bridge. Other hosts (the sync server) go to the network.
     */
    class Files(private val c: Context) : WebViewClient() {

        override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? {
            val u = req.url
            // Only the app's own origin; a server at http://localhost:<port> (tests) is the network.
            if (u.scheme != "https" || u.host != "localhost" || u.port != -1) return null
            var path = u.path ?: "/"
            var input = open(path)
            // A route of the single-page app (/background): its shell.
            if (input == null && !path.substringAfterLast('/').contains('.')) {
                path = "/index.html"
                input = open(path)
            }
            if (input == null) return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null)
            return WebResourceResponse(mime(path), null, input)
        }

        /**
         * Only ever the APK's files: never a folder Capacitor's `serverBasePath` names, which a live
         * update of an older APK left set until the app's next start (v5HB8aXi).
         */
        internal fun open(requested: String): InputStream? {
            val path = if (requested.endsWith("/")) requested + "index.html" else requested
            if (".." in path) return null
            return try {
                c.assets.open("public$path")
            } catch (_: Exception) {
                null
            }
        }

        companion object {
            fun mime(path: String): String =
                when (val ext = path.substringAfterLast('.').lowercase()) {
                    "js", "mjs" -> "text/javascript"
                    "wasm" -> "application/wasm"
                    "json", "webmanifest" -> "application/json"
                    "html" -> "text/html"
                    "css" -> "text/css"
                    else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
                }
        }
    }
}
