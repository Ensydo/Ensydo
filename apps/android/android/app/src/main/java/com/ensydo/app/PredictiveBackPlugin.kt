package com.ensydo.app

import android.animation.ValueAnimator
import android.content.ComponentCallbacks
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Outline
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.webkit.WebView
import android.view.animation.DecelerateInterpolator
import android.view.animation.PathInterpolator
import android.widget.ImageView
import androidx.activity.BackEventCompat
import androidx.activity.OnBackPressedCallback
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.WebViewListener
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Android's predictive Back for the page (apps/web lib/native/predictive-back.svelte.ts), while the
 * developer flag `predictive-back` is on (hYNd0mag). Off, it does nothing and @capacitor/app's own
 * Back handler runs as before.
 *
 * On, the page's Back goes through this callback instead of @capacitor/app's, which is always
 * enabled and so keeps Android from ever showing its own back-to-home peek (the page turns that one
 * off with its `toggleBackButtonHandler`, and on again after a reload). This one is enabled only
 * while the page has something Back closes (`sync`: an open layer, or a history entry to go back
 * to); with nothing, Android takes the gesture and shows its home peek.
 *
 * The gesture's start, progress, cancel and commit go to the page (events `backStarted`,
 * `backProgress`, `backCancelled`, `backInvoked`), which draws the peek of its top layer (a card, a
 * sheet). Back to the list before (a history entry, nothing open) is peeked here instead, with no
 * traffic per frame: the page asks for a `snapshot` of a list once it has stood still a while with
 * nothing open on it (PixelCopy, half resolution, memory only, the last 2 entries' kept); the
 * gesture back to that entry shows it behind the WebView and moves the
 * WebView itself. On commit the WebView slides away over the snapshot, the page goes back, and once
 * it has drawn the list (`painted`) the WebView is put back over it and the snapshot goes.
 * Snapshots are dropped when the app goes to the background (so none survives a lock), on any
 * configuration change (rotation, dark mode), when the WebView's size changes (the keyboard) and
 * when the page loads again (a logout, an update: it says again whether the flag is on).
 *
 * Android 14 (API 34) and later only: before, Back has no progress to peek with, and Android's own
 * Back at the start would finish the activity where the app's minimizes it.
 */
@CapacitorPlugin(name = "PredictiveBack")
class PredictiveBackPlugin : Plugin() {
    /** The flag is on */
    private var on = false

    /** The page has an open layer Back closes */
    private var layers = false

    /** The history entry shown (SvelteKit's index), null before the page says */
    private var entry: Long? = null

    /** Snapshots of lists left, by the history entry they show; the newest last, at most 2 */
    private val snapshots = LinkedHashMap<Long, Snap>()

    /** A part of the page that stays where it is while the list peeks (the phone's bar), as drawn */
    private class Pin(val bitmap: Bitmap, val rect: Rect, val radius: Float)

    /** A list's picture (half resolution), with its pinned parts (full resolution) */
    private class Snap(val full: Bitmap, val size: Rect, val pins: List<Pin>)

    /** The pinned parts, laid over the WebView while it moves */
    private val pinViews = mutableListOf<ImageView>()

    /** The list peek in progress: the snapshot's view behind the WebView */
    private var peekView: ImageView? = null
    private var peekProgress = 0f
    private var peekEdge = BackEventCompat.EDGE_LEFT
    private var settle: ValueAnimator? = null
    private var waitPaint: Runnable? = null

    /** The page drew the list it went back to before the commit's slide had ended */
    private var paintedEarly = false

    /** Snapshots to drop once the peek that shows one is over */
    private var dropLater = false
    private val main = Handler(Looper.getMainLooper())

    private val callback = object : OnBackPressedCallback(false) {
        override fun handleOnBackStarted(backEvent: BackEventCompat) {
            val list = !layers && startListPeek(backEvent.swipeEdge)
            notifyListeners(
                "backStarted",
                JSObject().put("edge", edgeName(backEvent.swipeEdge)).put("list", list),
            )
        }

        override fun handleOnBackProgressed(backEvent: BackEventCompat) {
            if (peekView != null && settle == null) {
                peekProgress = backEvent.progress
                applyPeek(peekProgress)
                return
            }
            notifyListeners(
                "backProgress",
                JSObject()
                    .put("progress", backEvent.progress.toDouble())
                    .put("edge", edgeName(backEvent.swipeEdge)),
            )
        }

        override fun handleOnBackCancelled() {
            if (peekView != null) cancelListPeek()
            notifyListeners("backCancelled", JSObject())
        }

        override fun handleOnBackPressed() {
            val listPeek = peekView != null
            if (listPeek) commitListPeek()
            notifyListeners(
                "backInvoked",
                JSObject().put("canGoBack", bridge.webView.canGoBack()).put("list", listPeek),
            )
        }
    }

    private val configChanges = object : ComponentCallbacks {
        override fun onConfigurationChanged(newConfig: Configuration) = dropSnapshots()

        @Deprecated("Deprecated in Java")
        override fun onLowMemory() = dropSnapshots()
    }

    private val sizeChanges =
        View.OnLayoutChangeListener { _, l, t, r, b, ol, ot, or, ob ->
            if (r - l != or - ol || b - t != ob - ot) dropSnapshots()
        }

    override fun load() {
        activity.onBackPressedDispatcher.addCallback(activity, callback)
        activity.registerComponentCallbacks(configChanges)
        bridge.webView.addOnLayoutChangeListener(sizeChanges)
        // A new page (a reload: logout, an update) says again whether the flag is on: until then
        // nothing of the last one's stays (its snapshots least of all).
        bridge.addWebViewListener(object : WebViewListener() {
            override fun onPageStarted(webView: WebView) {
                on = false
                layers = false
                entry = null
                endListPeek()
                dropSnapshots()
                update()
            }
        })
    }

    override fun handleOnDestroy() {
        activity.unregisterComponentCallbacks(configChanges)
        bridge.webView.removeOnLayoutChangeListener(sizeChanges)
        dropSnapshots()
    }

    override fun handleOnPause() {
        super.handleOnPause()
        // Gone to the background (and maybe locked): no list content stays in memory.
        endListPeek()
        dropSnapshots()
    }

    /** `{ on }`: the flag. Answers whether predictive Back is in use (`{ on }`: not before Android 14). */
    @PluginMethod
    fun use(call: PluginCall) {
        val wanted = call.getBoolean("on", false) == true
        main.post {
            on = wanted && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
            if (!on) {
                endListPeek()
                dropSnapshots()
            }
            update()
            call.resolve(JSObject().put("on", on))
        }
    }

    /** `{ layers, entry }`: what Back would do now, after every change of the page's history. */
    @PluginMethod
    fun sync(call: PluginCall) {
        val l = call.getBoolean("layers", false) == true
        val e = call.getLong("entry")
        main.post {
            layers = l
            // A new entry here, or Back to this one: what was kept for it and after is another page's.
            if (e != null && e != entry) snapshots.keys.removeAll { it >= e }
            entry = e
            update()
            call.resolve()
        }
    }

    /**
     * `{ entry }`: a picture of the list shown now (still, nothing open on it), for the peek back to
     * it from the entries after. Replaces the one kept for this entry.
     */
    @PluginMethod
    fun snapshot(call: PluginCall) {
        val e = call.getLong("entry")
        val pinsAsked = call.getArray("pins")?.toList<org.json.JSONObject>() ?: emptyList()
        if (e == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.resolve(JSObject().put("taken", false))
            return
        }
        main.post {
            if (!on) return@post call.resolve(JSObject().put("taken", false))
            val web = bridge.webView
            if (web.width == 0 || web.height == 0) return@post call.resolve(JSObject().put("taken", false))
            val at = IntArray(2)
            web.getLocationInWindow(at)
            val taken = Rect(0, 0, web.width, web.height)
            val density = web.resources.displayMetrics.density
            // The pinned parts in WebView px (the page gives CSS px), inside it
            val pinRects = pinsAsked.mapNotNull { o ->
                val r = Rect(
                    (o.getDouble("x") * density).toInt(),
                    (o.getDouble("y") * density).toInt(),
                    ((o.getDouble("x") + o.getDouble("w")) * density).toInt(),
                    ((o.getDouble("y") + o.getDouble("h")) * density).toInt(),
                )
                if (r.width() > 0 && r.height() > 0 && r.intersect(taken)) r to (o.optDouble("r", 0.0) * density).toFloat()
                else null
            }
            val full = Bitmap.createBitmap(web.width / 2, web.height / 2, Bitmap.Config.RGB_565)
            val pinBitmaps = pinRects.map { (r, _) -> Bitmap.createBitmap(r.width(), r.height(), Bitmap.Config.ARGB_8888) }
            val inWindow = { r: Rect -> Rect(r.left + at[0], r.top + at[1], r.right + at[0], r.bottom + at[1]) }
            var left = 1 + pinRects.size
            var ok = true
            val done = { result: Int ->
                ok = ok && result == PixelCopy.SUCCESS
                if (--left == 0) {
                    // (Not when its size changed meanwhile: the copy is of the old one.)
                    if (ok && on && web.width == taken.width() && web.height == taken.height()) {
                        snapshots.remove(e)
                        snapshots[e] = Snap(
                            full,
                            taken,
                            pinRects.mapIndexed { i, (r, radius) -> Pin(pinBitmaps[i], r, radius) },
                        )
                        while (snapshots.size > 2) snapshots.remove(snapshots.keys.first())
                        call.resolve(JSObject().put("taken", true))
                    } else {
                        call.resolve(JSObject().put("taken", false))
                    }
                }
            }
            try {
                PixelCopy.request(activity.window, inWindow(taken), full, { done(it) }, main)
                pinRects.forEachIndexed { i, (r, _) ->
                    PixelCopy.request(activity.window, inWindow(r), pinBitmaps[i], { done(it) }, main)
                }
            } catch (x: IllegalArgumentException) {
                call.resolve(JSObject().put("taken", false))
            }
        }
    }

    /** The page has drawn the list it went back to: the WebView goes back over the snapshot. */
    @PluginMethod
    fun painted(call: PluginCall) {
        main.post {
            if (waitPaint != null) endListPeek()
            else if (peekView != null) paintedEarly = true
            call.resolve()
        }
    }

    /** Drops every snapshot (the app locked from the page, for one) */
    @PluginMethod
    fun forget(call: PluginCall) {
        main.post {
            dropSnapshots()
            call.resolve()
        }
    }

    private fun update() {
        callback.isEnabled = on && (layers || bridge.webView.canGoBack() || peekView != null)
    }

    private fun edgeName(edge: Int) = when (edge) {
        BackEventCompat.EDGE_LEFT -> "left"
        BackEventCompat.EDGE_RIGHT -> "right"
        else -> "none"
    }

    /** The snapshot of entry `e`, if it's of the WebView as it is now */
    private fun snapshotOf(e: Long): Snap? {
        val web = bridge.webView
        return snapshots[e]?.takeIf { it.size.width() == web.width && it.size.height() == web.height }
    }

    private fun startListPeek(edge: Int): Boolean {
        if (peekView != null) endListPeek()
        if (!bridge.webView.canGoBack()) return false
        paintedEarly = false
        val e = entry ?: return false
        val before = snapshotOf(e - 1) ?: return false
        // The bar stays put: its picture from the list shown now (none taken: no peek)
        val here = snapshotOf(e) ?: return false
        val web = bridge.webView
        val parent = web.parent as? ViewGroup ?: return false
        val view = ImageView(activity).apply {
            scaleType = ImageView.ScaleType.FIT_XY
            setImageBitmap(before.full)
            foreground = android.graphics.drawable.ColorDrawable(android.graphics.Color.BLACK).apply { alpha = 0 }
        }
        parent.addView(view, parent.indexOfChild(web), ViewGroup.LayoutParams(web.width, web.height))
        view.x = web.x
        view.y = web.y
        peekView = view
        val density = web.resources.displayMetrics.density
        for (pin in here.pins) {
            val v = ImageView(activity).apply {
                scaleType = ImageView.ScaleType.FIT_XY
                setImageBitmap(pin.bitmap)
                outlineProvider = object : ViewOutlineProvider() {
                    override fun getOutline(v: View, outline: Outline) {
                        outline.setRoundRect(0, 0, v.width, v.height, pin.radius)
                        outline.alpha = PIN_SHADOW
                    }
                }
                clipToOutline = true
                // Over the WebView, whose elevation grows with the gesture
                elevation = (ELEVATION_DP + 2) * density
            }
            parent.addView(v, ViewGroup.LayoutParams(pin.rect.width(), pin.rect.height()))
            v.x = web.x + pin.rect.left
            v.y = web.y + pin.rect.top
            pinViews.add(v)
        }
        peekEdge = edge
        peekProgress = 0f
        val radius = RADIUS_DP * web.resources.displayMetrics.density
        web.outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(v: View, outline: Outline) =
                outline.setRoundRect(0, 0, v.width, v.height, radius * peekRadius)
        }
        web.clipToOutline = true
        // The page is drawn over the window's colour (PageColor), not its own: the WebView takes it
        // while it's moved, else the snapshot shows through it.
        val night = (web.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        web.setBackgroundColor(
            (activity.window.decorView.background as? android.graphics.drawable.ColorDrawable)?.color
                ?: if (night) android.graphics.Color.BLACK else android.graphics.Color.WHITE,
        )
        return true
    }

    /** The corners' share of RADIUS_DP now */
    private var peekRadius = 0f

    /** The WebView at `p` of the gesture: Material's predictive back for a screen */
    private fun applyPeek(p: Float) {
        val web = bridge.webView
        val density = web.resources.displayMetrics.density
        val eased = EASE.getInterpolation(p.coerceIn(0f, 1f))
        val scale = 1f - (1f - MIN_SCALE) * eased
        val shift = (web.width / 20f - 8 * density) * eased
        web.pivotX = web.width / 2f
        web.pivotY = web.height / 2f
        web.scaleX = scale
        web.scaleY = scale
        web.translationX = if (peekEdge == BackEventCompat.EDGE_RIGHT) -shift else shift
        peekRadius = eased
        web.invalidateOutline()
        // Apart from the list under it: a shadow, and the list a little dimmer
        web.elevation = ELEVATION_DP * density * eased
        peekView?.foreground?.alpha = (DIM * 255 * eased).toInt()
    }

    private fun cancelListPeek() {
        val from = peekProgress
        settle?.cancel()
        settle = ValueAnimator.ofFloat(from, 0f).apply {
            duration = CANCEL_MS
            interpolator = DecelerateInterpolator()
            addUpdateListener { applyPeek(it.animatedValue as Float) }
            addListener(onEnd {
                settle = null
                // Back where it was: the page shows its bar again, then says `painted` (the pinned
                // picture stays until then, so the bar is never missing for a frame).
                notifyListeners("listSettled", JSObject())
                waitForPaint()
            })
            start()
        }
    }

    /** Waits for `painted` (at most a while), then ends the peek */
    private fun waitForPaint() {
        if (paintedEarly) return endListPeek()
        val give = Runnable { endListPeek() }
        waitPaint = give
        main.postDelayed(give, PAINT_TIMEOUT_MS)
    }

    /** Back taken: the WebView slides off toward the swipe's side, the snapshot shows under it */
    private fun commitListPeek() {
        val web = bridge.webView
        settle?.cancel()
        val startX = web.translationX
        val dir = if (peekEdge == BackEventCompat.EDGE_RIGHT) -1f else 1f
        val startScale = web.scaleX
        settle = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = COMMIT_MS
            interpolator = PathInterpolator(0.3f, 0f, 0.8f, 0.15f)
            addUpdateListener {
                val t = it.animatedValue as Float
                web.translationX = startX + dir * web.width * t
                web.alpha = 1f - t
                web.scaleX = startScale
                web.scaleY = startScale
            }
            addListener(onEnd {
                settle = null
                // Hidden until the page has drawn the list under it (`painted`), at most a while.
                waitForPaint()
            })
            start()
        }
    }

    /** No peek: the WebView as it always is, the snapshot's view gone */
    private fun endListPeek() {
        settle?.let {
            settle = null
            it.cancel()
        }
        waitPaint?.let { main.removeCallbacks(it) }
        waitPaint = null
        paintedEarly = false
        val web = bridge.webView
        web.scaleX = 1f
        web.scaleY = 1f
        web.translationX = 0f
        web.alpha = 1f
        web.elevation = 0f
        web.clipToOutline = false
        web.setBackgroundColor(android.graphics.Color.TRANSPARENT)
        web.outlineProvider = ViewOutlineProvider.BACKGROUND
        peekRadius = 0f
        val view = peekView ?: return
        peekView = null
        val pins = pinViews.toList()
        pinViews.clear()
        // A frame later: the WebView's frame with the list (and its bar) is drawn over them first.
        web.postOnAnimation {
            for (v in pins + view) {
                (v.parent as? ViewGroup)?.removeView(v)
                v.setImageDrawable(null)
            }
        }
        update()
        if (dropLater) dropSnapshots()
    }

    private fun dropSnapshots() {
        // Not recycled: a snapshot's view may still be drawn for a frame (endListPeek); the GC takes them.
        if (peekView != null) {
            dropLater = true
            return
        }
        dropLater = false
        snapshots.clear()
    }

    private fun onEnd(f: () -> Unit) = object : android.animation.AnimatorListenerAdapter() {
        private var cancelled = false
        override fun onAnimationCancel(animation: android.animation.Animator) {
            cancelled = true
        }

        override fun onAnimationEnd(animation: android.animation.Animator) {
            if (!cancelled) f()
        }
    }

    companion object {
        private const val MIN_SCALE = 0.9f
        private const val RADIUS_DP = 28f
        private const val ELEVATION_DP = 12f
        /** How dim the list under it gets, at the gesture's end */
        private const val DIM = 0.12f
        /** How dark the pinned bar's shadow is (its elevation is the WebView's and more) */
        private const val PIN_SHADOW = 0.3f
        private const val CANCEL_MS = 200L
        private const val COMMIT_MS = 180L
        private const val PAINT_TIMEOUT_MS = 1500L
        /** Material's progress curve for predictive back (emphasized decelerate-ish) */
        private val EASE = PathInterpolator(0.1f, 0.1f, 0f, 1f)
    }
}
