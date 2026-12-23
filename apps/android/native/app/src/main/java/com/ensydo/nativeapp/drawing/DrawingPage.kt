package com.ensydo.nativeapp.drawing

import android.annotation.SuppressLint
import android.content.Context
import android.content.MutableContextWrapper
import android.content.res.AssetManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebMessage
import android.webkit.WebMessagePort
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream
import java.io.IOException

/**
 * The drawing editor's WebView: the web's Excalidraw (`assets/drawing/`, built from
 * apps/web/src/lib/drawing/android by app/build.gradle `drawingAsset`), and nothing else.
 *
 * - It loads from the APK's assets alone: every request is answered here, by a file of that folder
 *   or refused; the network, files, content providers and storage are off, and it can't navigate.
 * - It speaks only over one message port, handed to that page's origin once it has loaded
 *   ([DrawingSession] checks what comes). No JavaScript interface, no keys, no names.
 * - Its console is silent: Chromium would write it to logcat, and it can quote the drawing.
 *
 * It outlives a rotation ([attach], [detach]): drawing goes on where it was. Main thread only; throws
 * when the phone has no WebView (or it's being updated).
 */
// @feature:attachments.drawing
class DrawingPage(context: Context, private val session: DrawingSession, private val lang: String, private var dark: Boolean) {
    private val app = context.applicationContext
    private val around = MutableContextWrapper(context)
    private var port: WebMessagePort? = null

    /** Its WebView is destroyed. */
    var over = false
        private set

    val view: WebView = WebView(around)

    init {
        lockDown()
        view.webChromeClient = Silent
        view.webViewClient = Client()
        view.loadUrl("$ORIGIN/index.html")
    }

    @SuppressLint("SetJavaScriptEnabled") // Our own page, from the APK's assets; everything else is refused below.
    @Suppress("DEPRECATION") // The two file: ones: off by default since API 16, said anyway.
    private fun lockDown() {
        with(view.settings) {
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            blockNetworkLoads = true
            domStorageEnabled = false
            javaScriptCanOpenWindowsAutomatically = false
            setGeolocationEnabled(false)
            cacheMode = WebSettings.LOAD_NO_CACHE
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            // It looks addresses up at Google; there's only ours.
            safeBrowsingEnabled = false
            // Excalidraw zooms its canvas itself.
            setSupportZoom(false)
        }
        view.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        view.setDownloadListener(null)
    }

    /** The view for a screen in [context], taken from the one before. */
    fun attach(context: Context): WebView {
        around.baseContext = context
        (view.parent as? ViewGroup)?.removeView(view)
        // Said, or its new parent says WRAP_CONTENT, for which a WebView lays its page out 0 high: nothing to see or to draw on.
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        return view
    }

    /** The screen in [context] goes: the page doesn't hold on to its activity (another screen's may have it already). */
    fun detach(context: Context) {
        if (around.baseContext === context) around.baseContext = app
    }

    /** The page's colours. */
    fun theme(dark: Boolean) {
        this.dark = dark
        session.theme(dark)
    }

    fun destroy() {
        if (over) return
        over = true
        port?.close()
        port = null
        (view.parent as? ViewGroup)?.removeView(view)
        view.destroy()
    }

    /** The loaded page gets its port, once. */
    private fun connect() {
        if (over || port != null) return
        val (ours, theirs) = view.createWebMessageChannel()
        port = ours
        val main = Handler(Looper.getMainLooper())
        val speak = DrawingSession.Port { text -> main.post { if (!over) ours.postMessage(WebMessage(text)) } }
        ours.setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
            override fun onMessage(p: WebMessagePort, m: WebMessage) = session.said(speak, m.data)
        })
        session.page(speak, lang, dark)
        view.postWebMessage(WebMessage("", arrayOf(theirs)), Uri.parse(ORIGIN))
    }

    private fun lost() {
        if (over) return
        destroy()
        session.gone()
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse = answer(app.assets, r.method, r.url)

        // Nowhere to go: a link in a drawing doesn't open.
        override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true

        override fun onPageFinished(v: WebView, url: String) {
            if (url == "$ORIGIN/index.html") connect()
        }

        override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) {
            if (r.isForMainFrame) lost()
        }

        // The renderer died (memory, a crash): the app goes on, with a new page.
        override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
            lost()
            return true
        }
    }

    /** Says nothing, asks for nothing: permissions and dialogs are refused by default, the console isn't logged. */
    private object Silent : WebChromeClient() {
        override fun onConsoleMessage(m: ConsoleMessage?) = true
    }

    companion object {
        /** The page's own origin: no server has it (`.invalid`, RFC 2606), only [answer]. */
        internal const val ORIGIN = "https://drawing.ensydo.invalid"
        private const val HOST = "drawing.ensydo.invalid"
        private val FILE = Regex("(?:[A-Za-z0-9_@-][A-Za-z0-9._@-]*/)*[A-Za-z0-9_@-][A-Za-z0-9._@-]*")
        private val TYPES = mapOf("html" to "text/html", "js" to "text/javascript", "css" to "text/css", "woff2" to "font/woff2")

        /** The page's file at [url], or a refusal: only a GET of a file in the APK's `drawing/`. */
        internal fun answer(assets: AssetManager, method: String, url: Uri): WebResourceResponse {
            val path = url.path.orEmpty().removePrefix("/")
            val type = TYPES[path.substringAfterLast('.', "")]
            if (method != "GET" || url.scheme != "https" || url.encodedAuthority != HOST || type == null || !FILE.matches(path)) return refused(403, "Forbidden")
            return try {
                WebResourceResponse(type, "utf-8", 200, "OK", mapOf("X-Content-Type-Options" to "nosniff", "Cache-Control" to "no-store"), assets.open("drawing/$path"))
            } catch (_: IOException) {
                refused(404, "Not Found")
            }
        }

        private fun refused(code: Int, reason: String) = WebResourceResponse("text/plain", "utf-8", code, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }
}
