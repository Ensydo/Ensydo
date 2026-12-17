package com.ensydo.nativeapp.notes

import androidx.annotation.VisibleForTesting
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.toArgb
import com.ensydo.nativeapp.ui.EnsydoColors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * The colours Mermaid draws with, from the app's tokens as `#rrggbb` (the web's `themeVariables`
 * reads the same tokens from the page, diagram-render.ts). [dark] is the cache key: the light and the
 * dark colours are each one set.
 */
@Immutable
data class DiagramTheme(
    val dark: Boolean,
    val background: String,
    val foreground: String,
    val muted: String,
    val mutedForeground: String,
    val border: String,
    val card: String,
) {
    companion object {
        /** Mermaid's colour maths needs opaque colours: a translucent token (the dark border) is mixed over the page colour, as the web reads them off a canvas. */
        fun of(c: EnsydoColors): DiagramTheme {
            fun hex(x: Color) = "#%06x".format(x.compositeOver(c.background).toArgb() and 0xFFFFFF)
            return DiagramTheme(c.dark, hex(c.background), hex(c.foreground), hex(c.muted), hex(c.mutedForeground), hex(c.border), hex(c.taskCard))
        }
    }
}

/** What drawing a diagram came to: the picture (and its size in dp, the same on every theme), or why not. */
@Immutable
sealed interface DiagramResult {
    /** [image] is [widthDp] by [heightDp] when drawn at the density it was made for. */
    class Drawn(val image: ImageBitmap, val widthDp: Float, val heightDp: Float) : DiagramResult {
        val bytes: Int get() = image.width * image.height * 4
    }

    /** Mermaid can't draw this text ([message] is its own, English). [transient]: the renderer wasn't there; try again later, nothing is remembered. */
    class Failed(val message: String, val transient: Boolean = false) : DiagramResult
}

/** Draws a diagram's text as a picture: the WebView with Mermaid in the app ([WebViewDiagramRenderer]), a fake in tests. Any thread; one call at a time. */
interface DiagramRenderer {
    /** [density]: the picture's pixels per dp. */
    suspend fun render(source: String, theme: DiagramTheme, density: Float): DiagramResult

    /** A draw got stuck: drop whatever is drawing and start afresh with the next one. */
    fun reset() {}
}

/**
 * The notes' diagrams (AhwwSInz): one per app, in front of the one renderer. A diagram is drawn once
 * per (text, theme) and kept (the newest ones, up to [maxBytes] of pictures, as the web keeps 100 drawings),
 * one at a time (Mermaid isn't reentrant), and the same diagram asked twice at once is drawn once.
 * Nothing here runs on the main thread but the map lookups of [peek].
 */
class DiagramDrawer(
    private val renderer: DiagramRenderer,
    private val density: Float = 3f,
    private val maxBytes: Int = 24 * 1024 * 1024,
    private val timeoutMs: Long = 30_000,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val mutex = Mutex()
    private val lock = Any()
    private val cache = object : LinkedHashMap<String, DiagramResult>(16, 0.75f, true) {}
    private val inflight = HashMap<String, Deferred<DiagramResult>>()
    private val sizes = HashMap<String, Pair<Float, Float>>()
    private var bytes = 0
    private val returning = java.util.concurrent.atomic.AtomicInteger()

    /** The drawing, when it is done already (else null: [draw]). */
    fun peek(source: String, theme: DiagramTheme): DiagramResult? = synchronized(lock) { cache[key(source, theme)] }

    /** The size this text had when it was last drawn (in dp, on any theme), so its place can be kept before it is drawn again. */
    fun knownSize(source: String): Pair<Float, Float>? = synchronized(lock) { sizes[source] }

    /** The diagram for this text in this theme, drawn once. */
    suspend fun draw(source: String, theme: DiagramTheme): DiagramResult {
        peek(source, theme)?.let { return it }
        returning.incrementAndGet()
        try {
            return drawn(source, theme)
        } finally {
            returning.decrementAndGet()
        }
    }

    private suspend fun drawn(source: String, theme: DiagramTheme): DiagramResult {
        val key = key(source, theme)
        val job = synchronized(lock) {
            inflight.getOrPut(key) {
                scope.async {
                    val result = try {
                        mutex.withLock { withTimeout(timeoutMs) { renderer.render(source, theme, density) } }
                    } catch (e: TimeoutCancellationException) {
                        // Stuck: the renderer starts afresh for the next diagram; this one stays failed for the session (no retry loop).
                        renderer.reset()
                        DiagramResult.Failed("timed out")
                    } catch (e: kotlinx.coroutines.CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        DiagramResult.Failed(e.message ?: "cannot draw", transient = true)
                    }
                    store(key, source, result)
                    result
                }
            }
        }
        return job.await()
    }

    /**
     * Tests: waits for the drawings under way (and any they start) to finish; true when there were any, or when a
     * [draw] hasn't returned to its caller yet. A drawing's job counts as done before its answer is handed to the
     * caller's thread (a post to the main looper, from the drawer's thread, a moment later): the caller runs that
     * looper and asks again until this is false.
     */
    @VisibleForTesting
    internal suspend fun settle(): Boolean {
        var any = false
        while (true) {
            val running = scope.coroutineContext.job.children.toList()
            if (running.isEmpty()) return any || returning.get() > 0
            any = true
            running.joinAll()
        }
    }

    private fun store(key: String, source: String, result: DiagramResult) = synchronized(lock) {
        inflight.remove(key)
        if (result is DiagramResult.Failed && result.transient) return@synchronized
        if (result is DiagramResult.Drawn) {
            bytes += result.bytes
            if (sizes.size > 200) sizes.remove(sizes.keys.first())
            sizes[source] = result.widthDp to result.heightDp
        }
        (cache.put(key, result) as? DiagramResult.Drawn)?.let { bytes -= it.bytes }
        val it = cache.entries.iterator()
        // Oldest first; the newest one stays whatever its size.
        while (bytes > maxBytes && cache.size > 1 && it.hasNext()) {
            val e = it.next()
            (e.value as? DiagramResult.Drawn)?.let { d -> bytes -= d.bytes }
            it.remove()
        }
    }

    private fun key(source: String, theme: DiagramTheme) = "${if (theme.dark) "dark" else "light"}\u0000$source"
}
