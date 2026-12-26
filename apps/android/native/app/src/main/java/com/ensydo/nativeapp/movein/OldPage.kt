package com.ensydo.nativeapp.movein

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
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
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

/** The Capacitor app's stored data, asked piece by piece (assets/movein/page.js says what it answers). */
interface OldData {
    /** The answer's `ok`: a JSONObject, a JSONArray, a String or null. Throws [OldDataException]. */
    suspend fun ask(op: String, q: JSONObject = JSONObject()): Any?
}

/**
 * The old data can't be read (now): [reason] names the kind of failure, never what's in it.
 * [lost]: the page itself is gone, and answers nothing any more; else only this can't be read.
 */
class OldDataException(val reason: String, val lost: Boolean = false) : Exception(reason)

/**
 * The Capacitor app's origin opened once more, off screen, to read what it kept: a page of the
 * APK's own (`assets/movein/`), and nothing else.
 *
 * - Every request is answered here: the page's own files, or 404. No network, files or content
 *   providers, and it can't navigate.
 * - It speaks only over one message port, handed to that origin's page once it has loaded. No
 *   JavaScript interface; no key ever goes to it.
 * - Its console is silent: Chromium would write it to logcat.
 *
 * Any failure (no WebView, being updated, the renderer gone, no answer in time) is an
 * [OldDataException], never an empty answer: nobody may take "can't read" for "nothing there".
 */
class OldPage private constructor(private val app: Context, private val page: String) : OldData {
    private lateinit var view: WebView
    private var port: WebMessagePort? = null
    private val ready = CompletableDeferred<Unit>()
    private val one = Mutex()

    @Volatile
    private var waiting: CompletableDeferred<String>? = null

    @Volatile
    private var lost: OldDataException? = null

    override suspend fun ask(op: String, q: JSONObject): Any? = one.withLock {
        lost?.let { throw it }
        val answer = CompletableDeferred<String>().also { waiting = it }
        // It may have gone just before there was someone to tell.
        lost?.let { throw it }
        val id = ++last
        val text = q.put("id", id).put("op", op).toString()
        withContext(Dispatchers.Main) { port?.postMessage(WebMessage(text)) }
        val said = try {
            withTimeout(ANSWER_MS) { answer.await() }
        } catch (_: TimeoutCancellationException) {
            throw OldDataException("timeout", lost = true).also(::gone)
        } finally {
            waiting = null
        }
        val o = JSONObject(said)
        if (o.optInt("id") != id) throw OldDataException("order", lost = true).also(::gone)
        if (o.has("error")) throw OldDataException(o.getString("error"))
        if (o.isNull("ok")) null else o.get("ok")
    }

    /** Touched under [one] only. */
    private var last = 0

    private fun gone(why: OldDataException) {
        if (lost == null) lost = why
        ready.completeExceptionally(why)
        waiting?.completeExceptionally(why)
    }

    /** Main thread. */
    @SuppressLint("SetJavaScriptEnabled") // Our own page, from the APK's assets; everything else is refused below.
    @Suppress("DEPRECATION") // The file: ones (off by default, said anyway) and databaseEnabled, which the old app set.
    private fun load() {
        ServiceWorkerController.getInstance().setServiceWorkerClient(object : ServiceWorkerClient() {
            override fun shouldInterceptRequest(r: WebResourceRequest) = refused()
        })
        view = WebView(app)
        with(view.settings) {
            javaScriptEnabled = true
            // The old app's storage is what this is about.
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            blockNetworkLoads = true
            javaScriptCanOpenWindowsAutomatically = false
            setGeolocationEnabled(false)
            cacheMode = WebSettings.LOAD_NO_CACHE
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            safeBrowsingEnabled = false
        }
        view.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        view.setDownloadListener(null)
        view.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage?) = true
        }
        view.webViewClient = Client()
        view.loadUrl(page)
    }

    private fun connect() {
        if (port != null || lost != null) return
        val (ours, theirs) = view.createWebMessageChannel()
        port = ours
        ours.setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
            // The first message says it listens; each one after answers the question asked.
            override fun onMessage(p: WebMessagePort, m: WebMessage) {
                if (!ready.complete(Unit)) waiting?.complete(m.data.orEmpty())
            }
        })
        view.postWebMessage(WebMessage("", arrayOf(theirs)), Uri.parse(ORIGIN))
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse {
            // forget.js, which deletes, is only there for the page made for it.
            val files = if (page == FORGET) FORGET_FILES else FILES
            val type = files[r.url.toString()].takeIf { r.method == "GET" } ?: return refused()
            val headers = mapOf("X-Content-Type-Options" to "nosniff", "Cache-Control" to "no-store")
            return WebResourceResponse(type, "utf-8", 200, "OK", headers, app.assets.open("movein/${r.url.lastPathSegment}"))
        }

        override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true

        override fun onPageFinished(v: WebView, url: String) {
            if (url == page) connect()
        }

        override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) {
            if (r.isForMainFrame) gone(OldDataException("load", lost = true))
        }

        override fun onReceivedHttpError(v: WebView, r: WebResourceRequest, e: WebResourceResponse) {
            if (r.isForMainFrame) gone(OldDataException("load", lost = true))
        }

        // The renderer died (memory, a crash): the app goes on, and the move is tried again.
        override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
            gone(OldDataException("renderer", lost = true))
            return true
        }
    }

    companion object {
        /** The Capacitor app's origin (its WebView's storage is kept under it). */
        private const val ORIGIN = "https://localhost"

        /** Under a folder no build of the old app served. */
        private const val PAGE = "$ORIGIN/movein/index.html"
        private val FILES = mapOf(PAGE to "text/html", "$ORIGIN/movein/page.js" to "text/javascript")

        /** The page that also deletes ([OldCopy]). */
        private const val FORGET = "$ORIGIN/movein/forget.html"
        private val FORGET_FILES = FILES - PAGE + mapOf(FORGET to "text/html", "$ORIGIN/movein/forget.js" to "text/javascript")

        /** Why it wasn't opened: the disk is full ([hasRoom]). */
        const val NO_ROOM = "room"

        /** What Chromium writes when it opens its databases, with room to spare. */
        private const val ROOM = 16L shl 20

        /**
         * Whether the disk takes [ROOM] more, tried with a file in [dir], as the free space a phone
         * reports isn't all for apps. Chromium deletes the localStorage it can't open, and a full
         * disk is enough for that: the old data would be gone by looking at it.
         */
        internal fun hasRoom(dir: File, take: (RandomAccessFile) -> Unit = { Os.posix_fallocate(it.fd, 0, ROOM) }): Boolean {
            val file = File(dir, "room")
            return try {
                RandomAccessFile(file, "rw").use {
                    // Gone from the folder already, so a kill can't leave it behind.
                    file.delete()
                    take(it)
                }
                true
            } catch (e: ErrnoException) {
                // A file system that can't reserve says nothing about its room.
                e.errno != OsConstants.ENOSPC && e.errno != OsConstants.EDQUOT
            } catch (_: IOException) {
                false
            } finally {
                file.delete()
            }
        }

        /** The first WebView of a process loads Chromium: slow on an old phone. */
        private const val LOAD_MS = 60_000L

        /** One question, a megabyte or a table's count at most. */
        private const val ANSWER_MS = 60_000L

        /** Opens the page, lets [use] read (and with [forget] delete), and closes it, whatever happens. */
        suspend fun <T> open(c: Context, forget: Boolean = false, room: () -> Boolean = { hasRoom(c.noBackupFilesDir) }, use: suspend (OldData) -> T): T {
            if (!withContext(Dispatchers.IO) { room() }) throw OldDataException(NO_ROOM)
            val page = OldPage(c.applicationContext, if (forget) FORGET else PAGE)
            try {
                try {
                    withContext(Dispatchers.Main) { page.load() }
                } catch (e: RuntimeException) {
                    if (e is kotlinx.coroutines.CancellationException) throw e
                    // None on this phone, disabled, or being updated right now.
                    throw OldDataException("webview", lost = true)
                }
                try {
                    withTimeout(LOAD_MS) { page.ready.await() }
                } catch (_: TimeoutCancellationException) {
                    throw OldDataException("start", lost = true)
                }
                return use(page)
            } finally {
                withContext(kotlinx.coroutines.NonCancellable + Dispatchers.Main) {
                    page.gone(OldDataException("closed", lost = true))
                    page.port?.close()
                    if (page::view.isInitialized) page.view.destroy()
                }
            }
        }

        private fun refused() =
            WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }
}
