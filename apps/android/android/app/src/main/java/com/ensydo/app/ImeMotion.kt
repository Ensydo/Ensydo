package com.ensydo.app

import android.view.View
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject

/**
 * The keyboard's motion, told to the page as it starts (event `ime` of NativePlugin): where its top
 * will end in the page (CSS px from the WebView's top; null when it goes away), how long it takes
 * and its curve, sampled from Android's own interpolator. A browser only learns where the keyboard
 * is once it's up; with this the page moves what sits on it (the floating search, apps/web
 * FloatSearch.svelte) in one compositor animation with exactly the keyboard's timing, so the two
 * travel together.
 *
 * Otherwise the WebView is resized at the start (SystemBars pads the decor view by the keyboard),
 * and the window's background (PageColor) fills what the keyboard hasn't covered yet; `hold` keeps
 * it from that.
 */
object ImeMotion {
    /**
     * The keyboard overlays the page instead of shrinking it (`keyboardOverlay`, while the floating
     * search is open): SystemBars pads the decor view by the keyboard as its animation starts, so
     * the WebView shrank at once, what sat at the bottom was cut off and the list re-laid out
     * behind it while the keyboard was still rising. Held, the
     * padding stays as without a keyboard and the page doesn't hear of it; it moves what sits on
     * the keyboard itself, with the `ime` event's timing.
     */
    @Volatile
    private var overlay = false

    /** The decor view's bottom padding without a keyboard (SystemBars': 0 or the nav bar's) */
    private var baseBottom = 0

    fun hold(web: View, on: Boolean) {
        overlay = on
        // SystemBars runs again and this after it, with the hold as it is now.
        ViewCompat.requestApplyInsets(web.rootView)
    }

    /** Points of the curve sent: CSS `linear()` draws straight lines between them */
    private const val STEPS = 24

    fun install(web: View, send: (JSObject) -> Unit) {
        val callback = object : WindowInsetsAnimationCompat.Callback(DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
            override fun onStart(
                animation: WindowInsetsAnimationCompat,
                bounds: WindowInsetsAnimationCompat.BoundsCompat,
            ): WindowInsetsAnimationCompat.BoundsCompat {
                if (animation.typeMask and WindowInsetsCompat.Type.ime() == 0) return bounds
                // At the start the insets are already the end's.
                val insets = ViewCompat.getRootWindowInsets(web)
                val up = insets?.isVisible(WindowInsetsCompat.Type.ime()) == true
                val density = web.resources.displayMetrics.density
                val event = JSObject()
                if (up) {
                    val ime = insets!!.getInsets(WindowInsetsCompat.Type.ime()).bottom
                    val at = IntArray(2)
                    web.getLocationInWindow(at)
                    val keyboardTop = web.rootView.height - ime - at[1]
                    event.put("top", keyboardTop / density)
                } else {
                    event.put("top", JSObject.NULL)
                }
                val curve = JSArray()
                val shape = animation.interpolator
                for (s in 0..STEPS) {
                    val t = s.toFloat() / STEPS
                    curve.put(((shape?.getInterpolation(t) ?: t) * 1000).toInt() / 1000.0)
                }
                event.put("ms", animation.durationMillis.coerceAtLeast(0))
                event.put("curve", curve)
                send(event)
                return bounds
            }

            override fun onProgress(
                insets: WindowInsetsCompat,
                running: MutableList<WindowInsetsAnimationCompat>,
            ): WindowInsetsCompat = insets
        }
        ViewCompat.setWindowInsetsAnimationCallback(web, callback)
        // After SystemBars' listener on the decor view (it pads it by the keyboard): held, the
        // padding goes back and the WebView gets the insets without the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(web) { v, insets ->
            val decor = v.rootView
            val ime = WindowInsetsCompat.Type.ime()
            if (!insets.isVisible(ime)) {
                baseBottom = decor.paddingBottom
                return@setOnApplyWindowInsetsListener ViewCompat.onApplyWindowInsets(v, insets)
            }
            if (!overlay) return@setOnApplyWindowInsetsListener ViewCompat.onApplyWindowInsets(v, insets)
            if (decor.paddingBottom != baseBottom) {
                decor.setPadding(decor.paddingLeft, decor.paddingTop, decor.paddingRight, baseBottom)
            }
            val without = WindowInsetsCompat.Builder(insets)
                .setInsets(ime, Insets.NONE)
                .setVisible(ime, false)
                .build()
            ViewCompat.onApplyWindowInsets(v, without)
        }
    }
}
