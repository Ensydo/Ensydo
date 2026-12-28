package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.SeekableTransitionState
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.dp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/**
 * The back gesture's "Slide" (q18ditIG), for pages and for a sheet's: whichever edge the finger comes from, both pages
 * move to the right, the previous one solid and underneath. Under the finger they're at `v` (0 to 1, the gesture's
 * maximum); let go, `v` runs on to 1 while the page on top leaves by `gone` (0 to 1: from there to off the screen).
 * One that fades is at most as opaque as `fading` has it: from where the finger left it quickly to nothing (ksfwbE7V).
 */
internal object BackSlide {
    /** Its option in Settings › Developer. */
    const val PICK = "Slide"

    /** How long it takes from rest, as the Back button has it; a fast finger's is shorter. */
    const val MS = 320

    /** How long a page let go of takes to fade out, at most, and how much of the slide's own time. */
    const val FADE_MS = 120f
    const val FADE_PART = 0.6f

    fun top(s: BackStyle, v: Float, gone: Float, fading: Float = 1f) = BackPose(x = lerpF(s.far * v, 1f, gone), alpha = min(1f - s.fade * v, fading))

    fun under(s: BackStyle, v: Float) = BackPose(x = -s.under * (1f - v))

    /** How dark the previous page still is: 0 to 1, black. */
    fun dim(s: BackStyle, v: Float) = s.dark * (1f - v)

    /** How strong the shadow at the top page's edge is: it goes with the page, and before it is off the screen. */
    fun shadow(s: BackStyle, v: Float, gone: Float, fading: Float = 1f): Float = top(s, v, gone, fading).let { SHADOW * it.alpha * ((1f - it.x) * 5f).coerceIn(0f, 1f) }

    private const val SHADOW = 0.22f
}

internal val BackStyle.slides: Boolean get() = pick == BackSlide.PICK

/**
 * The back gesture as Signal has it (7TLYPFDU), the usual one for pages (7L1Metih): both pages move the same short way
 * to the right and stop there, while the one on top fades out and the previous one fades in. The gesture is that motion
 * under the finger: `v` is how far into it it is, even in time, and what's drawn follows its curve. Let go, the rest of
 * it plays. The numbers are the tryout page's.
 */
internal object BackShift {
    /** Its option in Settings › Developer. */
    const val PICK = "Signal"

    /** How long all of it takes, as the Back button has it. */
    const val MS = 200

    /** How long it takes back to rest when the gesture is taken back, and how: fast at first. */
    const val BACK_MS = 260
    val Back = Easing { 1f - (1f - it) * (1f - it) * (1f - it) }

    /** How far each page moves, of the width. */
    const val WAY = 0.12f

    val style = BackStyle(PICK, far = WAY, fade = 1f, reach = 1f, under = WAY)

    fun top(v: Float) = eased(v).let { BackPose(x = WAY * it, alpha = 1f - it) }

    fun under(v: Float) = eased(v).let { BackPose(x = -WAY * (1f - it), alpha = it) }

    private fun eased(v: Float) = FastOutSlowInEasing.transform(v.coerceIn(0f, 1f))

    /** The shadow beside the page on top, from its edge outwards: how strong, as a soft one falls off. */
    internal val SHADOW = listOf(0.11f, 0.068f, 0.035f, 0.015f, 0f)
}

/** What lies on the previous page in [BackShift]: the shadow along the left edge of the page on top, fading with it. */
internal fun DrawScope.shiftShade(v: Float) {
    val top = BackShift.top(v)
    if (v <= 0f || top.alpha <= 0f) return
    val wide = 28.dp.toPx()
    // (Drawn on the previous page, which is itself aside; each is on whole pixels, as [posed] has them.)
    val edge = round(top.x * size.width) - round(BackShift.under(v).x * size.width)
    // (A piece of two colours for each step: one gradient of all five, fading, brings the emulator's renderer down.)
    val steps = BackShift.SHADOW.size - 1
    for (i in 0 until steps) {
        val (right, left) = edge - round(wide * i / steps) to edge - round(wide * (i + 1) / steps)
        val colors = listOf(BackShift.SHADOW[i + 1], BackShift.SHADOW[i]).map { Color.Black.copy(alpha = it) }
        drawRect(Brush.horizontalGradient(colors, left, right), Offset(left, 0f), Size(right - left, size.height), alpha = top.alpha)
    }
}

internal val BackStyle.shifts: Boolean get() = pick == BackShift.PICK

/** It goes to the right, whichever edge the finger comes from. */
internal val BackStyle.rightward: Boolean get() = slides || shifts

/**
 * The rest of the way once the finger lets go at [v], [speed] (of `v`, per ms) fast. The two pages have different
 * ways left, so each goes on at the speed it had itself, and neither jerks.
 */
@Immutable
internal class SlideOut(private val s: BackStyle, v: Float, speed: Float) {
    private val below = Momentum(v, 1f, speed, BackSlide.MS.toFloat())
    private val top = Momentum(s.far * v, 1f, s.far * speed, BackSlide.MS.toFloat())

    /** Where the finger left it; one that doesn't fade (0 %) or that no finger moved (the Back button) has no fade of its own. */
    private val left = 1f - s.fade * v
    private val fades = s.fade > 0f && v > 0f
    private val fadeMs = if (!fades || left <= 0.01f) 0f else min(BackSlide.FADE_MS, BackSlide.FADE_PART * if (below.ms > 0) below.ms else top.ms)

    /** (A page that ends transparent is gone as soon as the one below is in place.) */
    val ms = if (fades || s.fade >= 0.99f) max(below.ms, fadeMs.roundToInt()) else max(below.ms, top.ms)

    /** The most of it that's still seen after [t] ms. */
    fun fading(t: Float) = when {
        !fades -> 1f
        t >= fadeMs -> 0f
        else -> left * (1f - Ease.CssEaseOut.transform(t / fadeMs))
    }

    /** Where it is after [t] ms. */
    fun v(t: Float) = below.at(if (below.ms == 0) 1f else t / below.ms)

    fun gone(t: Float): Float {
        val held = s.far * v(t)
        val x = top.at(if (top.ms == 0) 1f else t / top.ms)
        return if (held >= 1f) 1f else ((x - held) / (1f - held)).coerceIn(0f, 1f)
    }
}

/** What lies on the previous page: how dark it is, and the shadow of the page on top along its left edge, [tall] px high. */
internal fun DrawScope.slideShade(s: BackStyle, v: Float, gone: Float, fading: Float = 1f, tall: Float = size.height) {
    val dim = BackSlide.dim(s, v)
    // (Up to the right edge too, from where the page is still aside: the one on top may have faded there.)
    if (dim > 0f) drawRect(Color.Black, size = Size(size.width * (1f - BackSlide.under(s, v).x), tall), alpha = dim)
    val shadow = BackSlide.shadow(s, v, gone, fading)
    if (shadow <= 0f) return
    val wide = 28.dp.toPx()
    // (Drawn on the previous page, which is itself aside.)
    val edge = (BackSlide.top(s, v, gone).x - BackSlide.under(s, v).x) * size.width
    drawRect(Brush.horizontalGradient(listOf(Color.Transparent, Color.Black), edge - wide, edge), Offset(edge - wide, 0f), Size(wide, tall), alpha = shadow)
}

/** A sheet's two pages while one slides off the other ([SheetPages]): the pages' own transition only has the sheet's height. */
@Stable
internal class SlidPages {
    /** The page on top (its stack); null: none slides. */
    var top by mutableStateOf<List<*>?>(null)
        private set
    var v by mutableFloatStateOf(0f)
        private set
    var gone by mutableFloatStateOf(0f)
        private set
    var fading by mutableFloatStateOf(1f)
        private set

    /** The taller one's height: both cover it, so nothing shows past the shorter one's end. */
    var tall by mutableIntStateOf(0)
    private var speed = GestureSpeed()
    private var job: Job? = null

    /** It was let go of, and isn't gone yet. */
    var leaving = false
        private set

    /** [page] is on top, at rest; null: nothing slides from here on. */
    fun rest(page: List<*>?) {
        top = page
        v = 0f
        gone = 0f
        fading = 1f
        tall = 0
        speed = GestureSpeed()
    }

    /** The finger has it at [to]; [finger]: the same past the maximum too, where only its speed counts. */
    fun pull(to: Float, finger: Float, now: Long) {
        v = to
        speed.add(now, finger)
    }

    /** From [from] back to [to], on from where the finger let go or from rest. */
    suspend fun <S : List<*>> leave(at: SeekableTransitionState<S>, from: S, to: S, s: BackStyle, now: Long) = coroutineScope {
        if (top != from || at.targetState != to) rest(from)
        val out = SlideOut(s, v, speed.at(now))
        leaving = true
        launch {
            // (First the page below is there, then it moves.)
            at.seekTo(v, to)
            if (out.ms > 0) {
                animate(0f, out.ms.toFloat(), animationSpec = tween(out.ms, easing = LinearEasing)) { t, _ ->
                    v = out.v(t)
                    gone = out.gone(t)
                    fading = out.fading(t)
                    launch { at.seekTo(v, to) }
                }
            }
            v = 1f
            gone = 1f
            at.snapTo(to)
            leaving = false
        }.also { job = it }.join()
    }

    /** Back to rest, the way it came. */
    suspend fun <S : List<*>> takenBack(at: SeekableTransitionState<S>, under: S, now: Long) = coroutineScope {
        val back = Momentum(v, 0f, speed.at(now), EnsydoTokens.duration.move.toFloat())
        if (back.ms > 0) {
            animate(0f, 1f, animationSpec = tween(back.ms, easing = LinearEasing)) { t, _ ->
                v = back.at(t)
                launch { at.seekTo(v, under) }
            }
        }
    }

    /** The one that was leaving is gone, now, and not there any more once this returns: something else begins. */
    suspend fun <S : List<*>> finish(at: SeekableTransitionState<S>) {
        job?.cancel()
        // (Off the screen, not at rest: it's still there for a frame.)
        v = 1f
        gone = 1f
        leaving = false
        at.snapTo(at.targetState)
        withFrameNanos {}
    }

    /** [page]'s motion is over: once the other one isn't there any more, nothing slides, unless something else has begun. */
    suspend fun done(page: List<*>) {
        if (top != page) return
        withFrameNanos {}
        if (top == page && !leaving && (v == 0f || gone == 1f)) rest(null)
    }
}

/** A sheet's [page] (its stack) as [slid] has it, on its own [fill]. */
@Composable
internal fun Modifier.slidden(slid: SlidPages, page: List<*>, s: BackStyle, fill: Color): Modifier {
    // Its height without what it covers of a taller one: the sheet goes by that.
    val own = remember { IntArray(1) }
    return layout { m, c ->
        val p = m.measure(c)
        layout(p.width, own[0]) { p.place(0, 0) }
    }.pointerInput(slid, page) {
        // On its way out it takes no more taps.
        awaitPointerEventScope {
            while (true) {
                val e = awaitPointerEvent(PointerEventPass.Initial)
                if (slid.leaving && page == slid.top) e.changes.forEach { it.consume() }
            }
        }
    }.graphicsLayer {
        val top = slid.top ?: return@graphicsLayer
        val p = if (page == top) BackSlide.top(s, slid.v, slid.gone, slid.fading) else BackSlide.under(s, slid.v)
        translationX = p.x * size.width
        // (A deeper one than the top one has just gone.)
        alpha = if (page.size > top.size) 0f else p.alpha.coerceIn(0f, 1f)
    }.drawWithContent {
        drawRect(fill)
        drawContent()
        val top = slid.top
        if (top != null && page != top) slideShade(s, slid.v, slid.gone, slid.fading)
    }.layout { m, c ->
        val p = m.measure(c)
        own[0] = p.height
        if (slid.top != null && slid.tall < p.height) slid.tall = p.height
        layout(p.width, if (slid.top == null) p.height else max(p.height, slid.tall)) { p.place(0, 0) }
    }
}

/** Slide's five sliders for one [choice], and what to start from (the tryout's). */
@Immutable
internal class SlideTuning(val choice: DevSwitch, val sliders: List<DevSwitch>, val presets: List<Pair<String, List<Int>>>) {
    fun now(dev: DevState): List<Int> = sliders.map { dev.value(it) ?: it.usual }

    fun set(dev: DevState, to: List<Int>): DevState = sliders.zip(to).fold(dev) { d, (s, n) -> d.withValue(s, n.takeIf { it != s.usual }) }

    fun style(dev: DevState): BackStyle = now(dev).map { it / 100f }.let { (far, under, fade, reach, dark) -> BackStyle(BackSlide.PICK, far, fade, reach, under = under, dark = dark) }

    companion object {
        val Pages = SlideTuning(
            DevSwitches.BackPages,
            DevSwitches.backPagesSlide,
            listOf(
                "Slide 15 %" to listOf(15, 15, 100, 50, 0),
                "Slide and fade" to listOf(40, 30, 100, 60, 0),
                "Solid slide" to listOf(100, 30, 0, 100, 0),
                "Side by side" to listOf(100, 100, 0, 100, 0),
                "Short and light" to listOf(15, 12, 100, 50, 0),
            ),
        )
        val SheetPages = SlideTuning(
            DevSwitches.BackSheetPages,
            DevSwitches.backSheetPagesSlide,
            listOf(
                "Solid slide" to listOf(100, 25, 0, 60, 0),
                "Slide and fade" to listOf(40, 25, 100, 60, 0),
                "Side by side" to listOf(100, 100, 0, 60, 0),
                "Short and light" to listOf(15, 12, 100, 50, 0),
            ),
        )
        fun of(choice: DevSwitch): SlideTuning? = listOf(Pages, SheetPages).firstOrNull { it.choice == choice }
    }
}
