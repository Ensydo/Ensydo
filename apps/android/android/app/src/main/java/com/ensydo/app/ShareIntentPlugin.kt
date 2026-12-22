package com.ensydo.app

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.util.Log
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlin.concurrent.thread
import org.json.JSONException

/**
 * Text, a link or files shared from another app (Android's share sheet). The web app takes it
 * with take() and files() when it starts, and listens for "shared" while it runs (the text or the
 * files' list in the event); see apps/web/src/lib/native.
 *
 * Files are copied into the app's own storage (they may only be readable while the share lasts)
 * and listed in shared/pending.json (PendingShares) until the web app has attached each one to a
 * task (fileDone), so a share made offline is attached on a later start.
 */
@CapacitorPlugin(name = "ShareIntent")
class ShareIntentPlugin : Plugin() {

    private var pending: JSObject? = null
    private val shares by lazy { PendingShares.of(context) }

    override fun load() {
        receive(activity.intent, false)
    }

    override fun handleOnNewIntent(intent: Intent) {
        super.handleOnNewIntent(intent)
        receive(intent, true)
    }

    private fun receive(intent: Intent?, notify: Boolean) {
        if (intent == null) return
        if (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE) return
        val title = intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty()
        val text = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
        val uris = streams(intent, context.packageName)
        // Handled: don't take it again when the activity is recreated.
        intent.action = Intent.ACTION_MAIN
        if (uris.isEmpty()) {
            val shared = JSObject().apply {
                put("title", title)
                put("text", text)
                put("url", "")
            }
            // While the app runs, the text comes with the event: take() would wait behind every
            // plugin call the app makes as it comes back (they run one at a time), up to seconds
            // (WDYeGRm7). Kept for take() when nobody listens yet (a cold start).
            if (notify && hasListeners("shared")) {
                pending = null
                notifyListeners("shared", JSObject().apply { put("shared", shared) })
            } else {
                pending = shared
                if (notify) notifyListeners("shared", JSObject())
            }
            return
        }
        // Copying can take a moment (a video): not on the main thread. Told when it's there.
        val resolver = context.contentResolver
        thread {
            try {
                shares.add(title, text, uris.map { u -> PendingShares.Incoming(displayName(resolver, u), resolver.getType(u)) { resolver.openInputStream(u) } })
            } catch (e: Exception) {
                Log.e(TAG, "saving shared files failed", e)
            }
            // The list comes with the event, as text does: files() would wait behind every plugin
            // call the app makes as it comes back, seconds before the task opens (hb4sVXgG).
            notifyListeners("shared", JSObject().apply { put("files", filesNow()) })
        }
    }

    /**
     * Text or a link shared since the last call, or nothing; and the file shares not attached yet
     * (as files() answers), so a start asks once for both: each call waits its turn (hb4sVXgG).
     */
    @PluginMethod
    fun take(call: PluginCall) {
        val result = JSObject()
        pending?.let { result.put("shared", it) }
        result.put("files", filesNow())
        pending = null
        call.resolve(result)
    }

    /** The file shares not attached yet (each with its files, title and text). */
    @PluginMethod
    fun files(call: PluginCall) {
        call.resolve(JSObject().apply { put("shares", filesNow()) })
    }

    private fun filesNow(): JSArray = try {
        JSArray(shares.read().toString())
    } catch (_: JSONException) {
        JSArray()
    }

    /** The task a file share goes into, so a retry attaches to it instead of adding another. */
    @PluginMethod
    fun setTask(call: PluginCall) {
        try {
            shares.setTask(call.getString("id").orEmpty(), call.getString("taskId"))
            call.resolve()
        } catch (e: Exception) {
            call.reject("setTask failed", e)
        }
    }

    /** A file attached (or given up on): deleted, and the share with it once it has none left. */
    @PluginMethod
    fun fileDone(call: PluginCall) {
        try {
            shares.fileDone(call.getString("id").orEmpty(), call.getString("path").orEmpty())
            call.resolve()
        } catch (e: Exception) {
            call.reject("fileDone failed", e)
        }
    }

    companion object {
        private const val TAG = "ShareIntent"

        /**
         * The files an ACTION_SEND or ACTION_SEND_MULTIPLE intent carries that we may copy: only
         * other apps' content URIs. A file:// URI or one of our own providers would let the sender
         * have us copy one of our private files into an attachment.
         */
        fun streams(intent: Intent, ownPackage: String): List<Uri> = all(intent).filter { u ->
            // (Without the user in front, `0@…`: Android opens the same provider.)
            val authority = u.authority.orEmpty().substringAfterLast('@')
            u.scheme == ContentResolver.SCHEME_CONTENT && authority.isNotEmpty() &&
                authority != ownPackage && !authority.startsWith("$ownPackage.")
        }

        private fun all(intent: Intent): List<Uri> =
            if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
                val list = if (Build.VERSION.SDK_INT >= 33) {
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
                }
                list.orEmpty().filterNotNull()
            } else {
                val u = if (Build.VERSION.SDK_INT >= 33) {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(Intent.EXTRA_STREAM)
                }
                listOfNotNull(u)
            }

        fun displayName(resolver: ContentResolver, uri: Uri): String {
            try {
                resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                    if (c.moveToFirst() && !c.isNull(0)) return c.getString(0)
                }
            } catch (_: Exception) {
                // Some providers don't answer: the URI's last part below.
            }
            return uri.lastPathSegment.takeUnless { it.isNullOrEmpty() } ?: "file"
        }
    }
}
