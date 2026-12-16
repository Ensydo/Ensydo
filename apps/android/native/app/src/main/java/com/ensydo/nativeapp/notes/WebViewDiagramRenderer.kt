package com.ensydo.nativeapp.notes

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.BitmapFactory
import android.util.Base64
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebViewRenderProcess
import android.webkit.WebViewRenderProcessClient
import androidx.annotation.RequiresApi
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.ui.graphics.asImageBitmap
import java.io.ByteArrayInputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume
import org.json.JSONObject

/**
 * Draws a diagram with the Mermaid the web ships, in one hidden WebView that nothing but this app's own
 * files can load (`assets/diagram/`: the page, and Mermaid copied there at build time, app/build.gradle):
 * no network, so it draws offline. The page (`diagram.js`) sets Mermaid up as the web does (strict, the app's
 * colours) and answers with a PNG, which is decoded here and drawn by Compose as it is.
 *
 * Threads: a WebView lives on the main thread, so creating it, loading the page and handing it a diagram
 * are short main-thread calls (a few ms; the first one, creating the WebView, costs more and happens when
 * the first diagram comes into view, after the first frame, once the main thread is idle). The drawing itself runs in the WebView's renderer;
 * its answer arrives on a WebView thread and the PNG is decoded there. The JSON that goes in is built off the
 * main thread. There is one WebView for the whole app; one that gets stuck or loses its renderer is destroyed and the next diagram makes a new one.
 */
class WebViewDiagramRenderer(context: Context) : DiagramRenderer {
    private val app = context.applicationContext
    private val pending = ConcurrentHashMap<Int, CompletableDeferred<DiagramResult>>()
    private val ids = AtomicInteger()

    // Touched on the main thread only.
    private var web: WebView? = null
    private var loaded = CompletableDeferred<Unit>()

    override suspend fun render(source: String, theme: DiagramTheme, density: Float): DiagramResult {
        val id = ids.incrementAndGet()
        val call = "EnsydoDiagram.draw($id,${JSONObject.quote(source)},${themeJson(theme)},$density)"
        val answer = CompletableDeferred<DiagramResult>()
        pending[id] = answer
        return try {
            // The first diagram waits for the main thread to be idle and a moment after it (a card opening is
            // moving): creating a WebView loads Chromium, which takes a while there. The caller's timeout covers all of it.
            if (web == null) {
                delay(WARM_UP_MS)
                awaitMainIdle()
            }
            val page = withContext(Dispatchers.Main) { ensure() }
            page.await()
            withContext(Dispatchers.Main) { web?.evaluateJavascript(call, null) ?: error("no WebView") }
            answer.await()
        } catch (e: RuntimeException) {
            // No WebView on the device, or it is being updated.
            if (e is kotlinx.coroutines.CancellationException) throw e
            DiagramResult.Failed(e.message ?: "no WebView", transient = true)
        } finally {
            pending.remove(id)
        }
    }

    /** A draw got stuck (the drawer's timeout): the WebView goes, the next diagram makes a new one. */
    override fun reset() {
        Handler(Looper.getMainLooper()).post { drop(web) }
    }

    /** Main thread. */
    private fun drop(v: WebView?) {
        if (v == null || web !== v) return
        web = null
        v.destroy()
        loaded.completeExceptionally(IllegalStateException("the WebView was dropped"))
        pending.values.forEach { it.complete(DiagramResult.Failed("the WebView was dropped", transient = true)) }
    }

    private suspend fun awaitMainIdle() = withContext(Dispatchers.Main) {
        suspendCancellableCoroutine<Unit> { c ->
            Looper.myQueue().addIdleHandler {
                if (c.isActive) c.resume(Unit)
                false
            }
        }
    }

    private fun themeJson(t: DiagramTheme) = JSONObject()
        .put("dark", t.dark)
        .put("background", t.background)
        .put("foreground", t.foreground)
        .put("muted", t.muted)
        .put("mutedForeground", t.mutedForeground)
        .put("border", t.border)
        .put("card", t.card)
        .put("fontFamily", "sans-serif")
        .toString()

    /** The page's load, started once. Main thread. */
    @SuppressLint("SetJavaScriptEnabled") // Our own page and Mermaid, from the APK's assets; navigation and every other request are refused below.
    private fun ensure(): CompletableDeferred<Unit> {
        if (web != null) return loaded
        loaded = CompletableDeferred()
        val view = WebView(app)
        with(view.settings) {
            javaScriptEnabled = true
            // Assets stay reachable (file:///android_asset); the rest of the file system and the network are not.
            allowFileAccess = false
            allowContentAccess = false
            blockNetworkLoads = true
            domStorageEnabled = false
            javaScriptCanOpenWindowsAutomatically = false
        }
        // Chromium logs a page's console messages to logcat: Mermaid's carry the diagram's text, which is never logged.
        view.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage?) = true
        }
        // Stuck for good: ended, so the next diagram gets a new one (API 29+).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) view.setWebViewRenderProcessClient(Terminator)
        view.addJavascriptInterface(Bridge(), "Android")
        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? =
                if (r.url.toString().startsWith(PAGE_DIR)) null else WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))

            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true

            override fun onPageFinished(v: WebView, url: String) {
                if (web === v) loaded.complete(Unit)
            }

            override fun onReceivedError(v: WebView, r: WebResourceRequest, e: android.webkit.WebResourceError) {
                if (!r.isForMainFrame || web !== v) return
                drop(v)
            }

            // The renderer process died (memory): the next diagram starts a new WebView.
            override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (web === v) drop(v)
                return true
            }
        }
        // Never on screen, but Mermaid measures text: the view has a size.
        view.measure(
            android.view.View.MeasureSpec.makeMeasureSpec(PAGE_PX, android.view.View.MeasureSpec.EXACTLY),
            android.view.View.MeasureSpec.makeMeasureSpec(PAGE_PX, android.view.View.MeasureSpec.EXACTLY),
        )
        view.layout(0, 0, PAGE_PX, PAGE_PX)
        web = view
        view.loadUrl("${PAGE_DIR}index.html")
        return loaded
    }

    /** The page's answers, on a WebView thread. */
    private inner class Bridge {
        @JavascriptInterface
        fun done(id: Int, json: String) {
            val answer = pending[id] ?: return
            answer.complete(
                try {
                    val o = JSONObject(json)
                    if (o.has("error")) {
                        DiagramResult.Failed(o.getString("error"))
                    } else {
                        val png = Base64.decode(o.getString("png"), Base64.DEFAULT)
                        val bitmap = BitmapFactory.decodeByteArray(png, 0, png.size) ?: error("bad picture")
                        // The picture has w × scale pixels: its size in dp is the SVG's (CSS px are dp).
                        DiagramResult.Drawn(bitmap.asImageBitmap(), o.getDouble("width").toFloat(), o.getDouble("height").toFloat())
                    }
                } catch (e: Exception) {
                    DiagramResult.Failed(e.message ?: "cannot draw")
                },
            )
        }
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private object Terminator : WebViewRenderProcessClient() {
        override fun onRenderProcessUnresponsive(view: WebView, renderer: WebViewRenderProcess?) {
            renderer?.terminate()
        }

        override fun onRenderProcessResponsive(view: WebView, renderer: WebViewRenderProcess?) = Unit
    }

    private companion object {
        const val PAGE_DIR = "file:///android_asset/diagram/"
        const val PAGE_PX = 1080
        const val WARM_UP_MS = 400L
    }
}
