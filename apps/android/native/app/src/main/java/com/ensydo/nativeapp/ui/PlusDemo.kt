package com.ensydo.nativeapp.ui

import android.content.Context
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalWindowInfo
import kotlin.math.PI
import kotlin.math.min
import kotlin.math.sin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** The taps of + counted on this device (the web's `ensydo:add-demo`); [PlusDemo.DONE]: the demo played, or + was dragged. */
interface PlusDemoStore {
    fun load(): Int
    fun save(taps: Int)

    companion object {
        private const val KEY = "add-demo"

        /** The app's SharedPreferences (`ensydo`, with the device's other choices). */
        fun prefs(context: Context): PlusDemoStore = object : PlusDemoStore {
            private val app = context.applicationContext

            // Opened on first use, which is off the main thread.
            private val prefs by lazy { app.getSharedPreferences("ensydo", Context.MODE_PRIVATE) }

            override fun load() = prefs.getInt(KEY, 0)

            override fun save(taps: Int) {
                prefs.edit().putInt(KEY, taps).apply()
            }
        }
    }
}

/**
 * The one-time demo that + can be dragged (the web's add-demo.ts): after the third task added by
 * tapping +, it lifts by itself, glides up into the list while the room opens, and goes back;
 * nothing is added. Once per device; a drag of + into the list before that means it's known, and
 * it never plays.
 */
@Stable
class PlusDemo {
    /** Taps of + so far, or [DONE]; until the store is read ([read]), as if it had played. */
    private var taps by mutableStateOf(DONE)
    private var save: (Int) -> Unit = {}

    /** Tips show, and + wasn't dragged on another device. */
    var on by mutableStateOf(true)

    /** The third tap was made: it plays once the bar is calm. */
    val due get() = on && taps >= AFTER

    /** It plays: any touch ends it ([endsPlusDemo]). */
    var playing by mutableStateOf(false)
        internal set

    fun read(taps: Int, save: (Int) -> Unit) {
        this.taps = taps
        this.save = save
    }

    /** + was tapped where it could be dragged into the list. */
    fun tapped() {
        if (on && taps in 0 until AFTER) set(taps + 1)
    }

    /** It plays now, or + was dragged into the list: never again on this device. */
    fun done() {
        if (taps != DONE) set(DONE)
    }

    private fun set(n: Int) {
        taps = n
        save(n)
    }

    companion object {
        const val DONE = -1

        /** After this many tasks added by tapping +. */
        const val AFTER = 3
    }
}

/** Reads [PlusDemo]'s count off the main thread and keeps it in [store]. */
@Composable
internal fun PlusDemoKept(demo: PlusDemo, store: PlusDemoStore) = LaunchedEffect(demo, store) {
    val taps = withContext(Dispatchers.IO) { store.load() }
    // (Read by now, so a save only changes memory and is written later.)
    demo.read(taps, store::save)
}

/** How long the bar is calm before the demo plays, + lifts, glides up and stays over the room it opened (the web's playDemo). */
private const val CALM_MS = 700L
private const val LIFT_MS = 320L
private const val GLIDE_MS = 1000
private const val STAY_MS = 800L

/** How far up + glides, at most and as a share of its place's height, and to the left on its way (dp). */
private const val RISE_DP = 260f
private const val RISE_SHARE = 0.45f
private const val SWAY_DP = 24f

/** Plays the demo once it's due and nothing is open over the list ([calm]). [home]: +'s place. */
// @feature:onboarding.plus-drag-demo
@Composable
internal fun PlusDemoPlays(ui: Chrome, calm: Boolean, px: Float, home: () -> Rect?) {
    val demo = ui.plusDemo
    val reduced = LocalMotion.current.reduced
    // (A dialog, a sheet or a menu is a window of its own.)
    val still = calm && LocalWindowInfo.current.isWindowFocused
    LaunchedEffect(demo, demo.due && still) {
        if (!demo.due || !still) return@LaunchedEffect
        delay(CALM_MS)
        // (No rows to part, as on a board: later.)
        if (home() == null || !ui.plusTeaches || ui.plus.at != null || ui.plusBounds.isEmpty() && ui.plusHeads.none { it.key !is PlusSpot.Routine }) return@LaunchedEffect
        demo.done()
        demo.playing = !reduced
    }
    LaunchedEffect(demo, demo.playing && still) {
        if (!demo.playing) return@LaunchedEffect
        try {
            val at = home()
            if (still && at != null) ui.plusShows(at, px)
        } finally {
            // (Unless a touch ended it: + is that finger's then.)
            if (demo.playing) ui.plusDemoEnds()
        }
    }
}

/** + glides up into the list, a little to the left and back on its way, as a finger takes it, and stays a moment over the room it opened. */
private suspend fun Chrome.plusShows(home: Rect, px: Float) {
    delay(LIFT_MS)
    val rise = min(RISE_DP * px, home.center.y * RISE_SHARE)
    animate(0f, 1f, animationSpec = tween(GLIDE_MS, easing = Ease.Out)) { e, _ ->
        // (A touch may have ended it since the last frame.)
        if (plusDemo.playing) plusTo(Offset(-SWAY_DP * px * sin(e * PI).toFloat(), -rise * e), home, home.center, px)
    }
    delay(STAY_MS)
}

/** + goes back to its place and the room closes: nothing is added. */
private fun Chrome.plusDemoEnds() {
    plusDemo.playing = false
    plusEnd()
}

/**
 * While the demo plays, any touch ends it before anything else sees the touch, which then does
 * what it does; one on + itself, away from its place, only ends it (not what's under it), and so
 * does a tap on a row the room moved ([PlusRoom.taps]).
 */
internal fun Modifier.endsPlusDemo(ui: Chrome): Modifier = pointerInput(ui) {
    awaitPointerEventScope {
        while (true) {
            val ev = awaitPointerEvent(PointerEventPass.Initial)
            if (ev.type != PointerEventType.Press || !ui.plusDemo.playing) continue
            val moved = ui.plus.takeIf { it.at != null }?.let { it.home.translate(it.follow) }
            ui.plusDemoEnds()
            for (ch in ev.changes) if (moved?.contains(ch.position) == true) ch.consume()
        }
    }
}
