package com.ensydo.nativeapp.drawing

import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONException
import org.json.JSONObject

/**
 * A drawing open in the editor: the app's end of what it and its page say to each other
 * (apps/web/src/lib/drawing/android/bridge.ts, JSON text over one message port). The page gets the
 * drawing, the colours and the language, and gives back the drawing as it is: no keys, no names, no
 * way to ask for anything else. What it says is checked here: anything but the known messages, and
 * a drawing that is none, is dropped.
 *
 * It outlives a rotation, and the page: when the WebView's renderer dies, a new page
 * ([generation]) goes on with the last drawing it gave. Everything runs in order on [scope], off
 * the main thread; [read] gives the drawing's file (null: it can't be read) and [keep] writes what
 * was drawn.
 */
// @feature:attachments.drawing
class DrawingSession(
    val readOnly: Boolean,
    private val scope: CoroutineScope,
    private val read: suspend () -> String?,
    private val keep: suspend (String) -> Unit,
    /** A new drawing: it starts empty, nothing is [read]. */
    val fresh: Boolean = false,
) {
    enum class State { Loading, Open, Failed }

    /** How the page speaks: a text to its port. Any thread. */
    fun interface Port {
        fun post(text: String)
    }

    private sealed interface In {
        class Page(val port: Port, val lang: String, val dark: Boolean) : In
        class Said(val port: Port, val text: String) : In
        class Theme(val dark: Boolean) : In
        class Ask(val answer: CompletableDeferred<Boolean>) : In
        class Late(val port: Port) : In
        data object Gone : In
    }

    private val inbox = Channel<In>(Channel.UNLIMITED)
    private val now = MutableStateFlow(State.Loading)

    /** Whether the drawing is on screen yet. */
    val state: StateFlow<State> = now.asStateFlow()

    private val touched = MutableStateFlow(false)

    /** Whether something was drawn. */
    val changed: StateFlow<Boolean> = touched.asStateFlow()

    private val made = MutableStateFlow(0)

    /** Which page shows it: one more when the last one's renderer died. */
    val generation: StateFlow<Int> = made.asStateFlow()

    private val leaving = Channel<Unit>(Channel.CONFLATED)

    /** The page asks to be closed (Escape on a keyboard). */
    val closes: Flow<Unit> = leaving.receiveAsFlow()

    /** The drawing as the page gave it last; null while nothing was drawn. */
    private val latest = AtomicReference<String?>(null)

    init {
        scope.launch { for (m in inbox) handle(m) }
    }

    /** A loaded page, which speaks through [port]. */
    fun page(port: Port, lang: String, dark: Boolean) = put(In.Page(port, lang, dark))

    /** The page behind [port] said [text]. */
    fun said(port: Port, text: String?) {
        if (text != null && text.length <= MAX_CHARS) put(In.Said(port, text))
    }

    fun theme(dark: Boolean) = put(In.Theme(dark))

    /** The page's renderer died, or it couldn't load. */
    fun gone() = put(In.Gone)

    /** The drawing ([json]; null: nothing was drawn) and whether it's [sure] to be as it is on screen. */
    class Scene(val json: String?, val sure: Boolean) {
        override fun toString() = "Scene"
    }

    /** The drawing as it is now; when its page doesn't answer in [ASK_MS], or has died, as it gave it last. */
    suspend fun scene(): Scene {
        val answer = CompletableDeferred<Boolean>()
        put(In.Ask(answer))
        val answered = withTimeoutOrNull(ASK_MS) { answer.await() } ?: false
        return Scene(latest.get(), answered || !touched.value)
    }

    private fun put(m: In) {
        inbox.trySend(m)
    }

    // The loop's own from here on.
    private var port: Port? = null
    private var lang = "en"
    private var dark = false
    private var late: Job? = null
    private var asked = 0
    private val asks = HashMap<Int, CompletableDeferred<Boolean>>()

    private suspend fun handle(m: In) {
        when (m) {
            is In.Page -> {
                port = m.port
                lang = m.lang
                dark = m.dark
                late?.cancel()
                late = scope.launch {
                    delay(LOAD_MS)
                    put(In.Late(m.port))
                }
            }
            is In.Said -> if (m.port === port) heard(m.text)
            is In.Theme -> if (m.dark != dark) {
                dark = m.dark
                if (now.value == State.Open) say(JSONObject().put("t", "theme").put("theme", theme()))
            }
            is In.Ask -> if (now.value == State.Open && !readOnly) {
                val id = ++asked
                asks[id] = m.answer
                say(JSONObject().put("t", "ask").put("id", id))
            } else {
                // Its page isn't there (any more): what it gave is all there is.
                m.answer.complete(latest.get() != null)
            }
            is In.Late -> if (m.port === port && now.value == State.Loading) fail()
            In.Gone -> {
                port = null
                late?.cancel()
                answerAll()
                if (now.value == State.Failed) return
                if (made.value >= PAGES) return fail()
                now.value = State.Loading
                made.value++
            }
        }
    }

    private suspend fun heard(text: String) {
        val m = parsed(text) ?: return
        when (m.opt("t")) {
            "ready" -> if (now.value == State.Loading) {
                val json = latest.get() ?: if (fresh) null else read() ?: return fail()
                say(
                    JSONObject().put("t", "open").put("json", json ?: JSONObject.NULL).put("theme", theme())
                        .put("lang", lang).put("readOnly", readOnly),
                )
            }
            "opened" -> if (now.value == State.Loading) {
                late?.cancel()
                now.value = State.Open
            }
            "failed" -> if (now.value == State.Loading) fail()
            "changed" -> if (!readOnly) touched.value = true
            "draft" -> if (!readOnly) take(m)?.let { keep(it) }
            "scene" -> asks.remove(m.optInt("id"))?.let {
                // Only an answer that is one: a drawing, or that nothing was drawn.
                it.complete(readOnly || m.isNull("json") || take(m) != null)
            }
            "close" -> leaving.trySend(Unit)
        }
    }

    /** The drawing in [m], now the latest; null when it holds none. */
    private fun take(m: JSONObject): String? {
        val json = (m.opt("json") as? String)?.takeIf(::isDrawing) ?: return null
        latest.set(json)
        touched.value = true
        return json
    }

    private fun fail() {
        late?.cancel()
        now.value = State.Failed
        answerAll()
    }

    private fun answerAll() {
        asks.values.forEach { it.complete(false) }
        asks.clear()
    }

    private fun say(m: JSONObject) {
        port?.post(m.toString())
    }

    private fun theme() = if (dark) "dark" else "light"

    override fun toString() = "DrawingSession"

    companion object {
        /** How long a page may take to show the drawing: WebView's first start on a slow phone, and Excalidraw's. */
        const val LOAD_MS = 30_000L

        /** How long the page may take to give the drawing. */
        const val ASK_MS = 5_000L

        /** How often a page whose renderer died is made again. */
        private const val PAGES = 2

        /** Nothing the page says is longer (a drawing with pictures in it is long). */
        internal const val MAX_CHARS = 64 * 1024 * 1024

        /** Whether [json] is a drawing's file, as Excalidraw writes it. */
        internal fun isDrawing(json: String): Boolean =
            parsed(json)?.let { it.opt("type") == "excalidraw" && it.optJSONArray("elements") != null } ?: false

        /** [text] as an object; null when it's none, or nested deeper than can be read (another member's drawing may be). */
        private fun parsed(text: String): JSONObject? = try {
            JSONObject(text)
        } catch (_: JSONException) {
            null
        } catch (_: StackOverflowError) {
            null
        }
    }
}
