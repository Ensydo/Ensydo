package com.ensydo.app

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.webkit.WebView
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import com.ensydo.shared.Vault
import com.getcapacitor.BridgeActivity
import com.getcapacitor.JSObject
import com.getcapacitor.WebViewListener

class MainActivity : BridgeActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        if (createdAt == 0L) createdAt = System.currentTimeMillis()
        // Android's start splash stays until the page has drawn its own (app.html #boot-shell, the
        // same cube at the same size, res/drawable-*/splash_ensydo.png): one picture from the tap to
        // the app, not the splash, an empty white page, then the page's splash (Hb6HzjIT). At most
        // SPLASH_MAX_MS, so a page that never draws doesn't keep it up for good. (Committed isn't
        // drawn yet: the page's cube is an image, still loading and decoding then.)
        val splash = installSplashScreen()
        // The Keystore connected, the key found and the secure hardware warm while the WebView and
        // the page load: the start's first opens (token, device copy, local key) don't pay for it
        // (NyeOW4tD: the S23's start waited ~0.5 s for its hardware Keystore there).
        if (!Vault.warming.get()) Thread({ Vault.warm() }, "Vault warm-up").start()
        registerPlugin(ShareIntentPlugin::class.java)
        registerPlugin(TapPlugin::class.java)
        registerPlugin(VoicePlugin::class.java)
        registerPlugin(LocalNetworkPlugin::class.java)
        registerPlugin(NativePlugin::class.java)
        registerPlugin(PasskeyPlugin::class.java)
        registerPlugin(BackupFolderPlugin::class.java)
        registerPlugin(DownloadsPlugin::class.java)
        registerPlugin(ShareFilePlugin::class.java)
        registerPlugin(AttachPickerPlugin::class.java)
        super.onCreate(savedInstanceState)
        val until = SystemClock.uptimeMillis() + SPLASH_MAX_MS
        var drawn = false
        bridge.addWebViewListener(object : WebViewListener() {
            override fun onPageCommitVisible(view: WebView, url: String) {
                if (!drawn) whenSplashDrawn(view, until) { drawn = true }
            }
        })
        splash.setKeepOnScreenCondition { !drawn && SystemClock.uptimeMillis() < until }
        // The list runs on under the navigation bar, the page fading into it (BOuZt1bm, the
        // islands; routes/islands.css): no scrim of Android's own behind the 3-button bar.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
        // Old live updates' files (OldLiveUpdates), off the start's main thread.
        Thread { OldLiveUpdates.clear(applicationContext) }.start()
    }

    /** `done` once the page's start splash, its cube loaded, is in what the WebView draws */
    private fun whenSplashDrawn(web: WebView, until: Long, done: () -> Unit) {
        if (SystemClock.uptimeMillis() > until) return
        web.evaluateJavascript(SPLASH_LOADED) { loaded ->
            if (loaded != "false") {
                web.postVisualStateCallback(0, object : WebView.VisualStateCallback() {
                    override fun onComplete(requestId: Long) = done()
                })
            } else web.postDelayed({ whenSplashDrawn(web, until, done) }, 16)
        }
    }

    override fun onResume() {
        super.onResume()
        foreground = true
    }

    override fun onPause() {
        foreground = false
        super.onPause()
    }

    companion object {
        /** When the process's first MainActivity was made (wall-clock ms): NativePlugin.startTimes */
        @Volatile
        var createdAt = 0L

        /** The longest Android's start splash waits for the page to draw */
        private const val SPLASH_MAX_MS = 6000L

        /**
         * Whether the page's start splash (app.html #boot-shell) has drawn a frame with its cube
         * decoded, or there's none. Loaded isn't enough: an SVG is decoded when first drawn, and the page
         * showed its background without the cube for most of a second (the emulator, Hb6HzjIT).
         */
        private const val SPLASH_LOADED = """(() => {
            const s = document.getElementById('boot-shell');
            const i = s?.querySelector('img');
            if (!i || getComputedStyle(s).display === 'none') return true;
            if (window.__ensydoSplash === undefined) {
              window.__ensydoSplash = false;
              // Decoded, then a frame drawn with it (the second frame's callback: the first is out)
              const drawn = () =>
                requestAnimationFrame(() => requestAnimationFrame(() => (window.__ensydoSplash = true)));
              i.decode().then(drawn, drawn);
            }
            return window.__ensydoSplash;
          })()"""

        const val EXTRA_TASK = "com.ensydo.app.OPEN_TASK"
        /** When the tapped reminder of [EXTRA_TASK] was due (ms): it's seen up to then */
        const val EXTRA_REMINDER_AT = "com.ensydo.app.REMINDER_AT"
        const val EXTRA_VIEW = "com.ensydo.app.OPEN_VIEW"
        const val EXTRA_DRAFT = "com.ensydo.app.OPEN_DRAFT"
        /** A section of Settings, e.g. "notifications" */
        const val EXTRA_SETTINGS = "com.ensydo.app.OPEN_SETTINGS"

        /** A new task in the app ("inbox": at the Inbox's top), from the launcher shortcut. */
        const val EXTRA_ADD = "com.ensydo.app.ADD_TASK"

        @Volatile
        private var foreground = false

        /** The app is on screen: it syncs and applies the queue itself. */
        fun inForeground(): Boolean = foreground

        /** Opens the app at a task (null: as it was); [reminderAt]: from its reminder due then. */
        fun openIntent(c: Context, taskId: String?, code: Int, reminderAt: Long = 0L): PendingIntent {
            val i = Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            if (taskId != null) i.putExtra(EXTRA_TASK, taskId)
            if (taskId != null && reminderAt > 0) i.putExtra(EXTRA_REMINDER_AT, reminderAt)
            return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }

        fun viewIntent(c: Context, view: String): Intent =
            Intent(c, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(EXTRA_VIEW, view)

        fun settingsIntent(c: Context, section: String): Intent =
            Intent(c, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(EXTRA_SETTINGS, section)

        /** What an intent asks the web code to show ({ task } | { view } | { settings } | { add } | { draft }), or null. */
        fun openRequest(intent: Intent): JSObject? {
            val r = JSObject()
            val task = intent.getStringExtra(EXTRA_TASK)
            val view = intent.getStringExtra(EXTRA_VIEW)
            val draft = intent.getStringExtra(EXTRA_DRAFT)
            val add = intent.getStringExtra(EXTRA_ADD)
            val settings = intent.getStringExtra(EXTRA_SETTINGS)
            when {
                task != null -> {
                    r.put("task", task)
                    intent.getLongExtra(EXTRA_REMINDER_AT, 0L).takeIf { it > 0 }?.let { r.put("reminderAt", it) }
                }
                view != null -> r.put("view", view)
                settings != null -> r.put("settings", settings)
                add != null -> r.put("add", add)
                draft != null -> r.put("draft", draft)
                else -> return null
            }
            // Taken: not again when the activity is recreated.
            intent.removeExtra(EXTRA_TASK)
            intent.removeExtra(EXTRA_REMINDER_AT)
            intent.removeExtra(EXTRA_VIEW)
            intent.removeExtra(EXTRA_DRAFT)
            intent.removeExtra(EXTRA_ADD)
            intent.removeExtra(EXTRA_SETTINGS)
            return r
        }
    }
}
