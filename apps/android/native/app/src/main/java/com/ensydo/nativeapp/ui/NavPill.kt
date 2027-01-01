package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.calculateTargetValue
import androidx.compose.animation.core.animateDecay
import androidx.compose.animation.core.DecayAnimationSpec
import androidx.compose.animation.core.AnimationState
import android.os.SystemClock
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.guide.GuideTask
import com.ensydo.nativeapp.guide.guideAnchor
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.nativeapp.tips.tipAnchor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.max
import androidx.compose.ui.unit.min
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.ui.lucide.Menu
import com.ensydo.nativeapp.ui.lucide.Plus
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The bar's cards: Browse, a bottom sheet. */
enum class BarCard { Browse }

/**
 * Items a sliding finger can pick (slide up from a held bar button or the +, let go on an item):
 * each item puts its bounds here; the item under the finger is lit and ticks.
 */
@Stable
class PickRegistry {
    val rects = HashMap<String, Rect>()
    var lit by mutableStateOf<String?>(null)

    /**
     * Where nothing is picked (root): the bar while Browse is a sheet over it, so the finger still
     * on the Browse button (held, or a dragged task dwelling there) lights none of the rows under it.
     */
    var guard: Rect = Rect.Zero

    /** Where the sliding finger is (root), null while none slides: at a card's edge it scrolls ([edgeScroll]). */
    var finger by mutableStateOf<Offset?>(null)
        private set
    private var light: (Offset) -> Unit = {}

    /** A sliding finger is at [p]: [light] lights what's under it, now and as the card scrolls below it. */
    fun slide(p: Offset, light: (Offset) -> Unit) {
        this.light = light
        finger = p
        light(p)
    }

    /** Lights what's under the resting finger after its card scrolled. */
    fun relight() {
        finger?.let(light)
    }

    /** The finger is gone, or no longer picks. */
    fun rest() {
        finger = null
        light = {}
    }

    fun at(p: Offset): String? =
        if (guard.contains(p)) null else rects.entries.firstOrNull { it.value.contains(p) }?.key

    /** The item whose span holds [x] among those keyed [prefix] (a strip: the finger may drift up or down). */
    fun atX(x: Float, prefix: String): String? =
        rects.entries.firstOrNull { it.key.startsWith(prefix) && x >= it.value.left && x < it.value.right }?.key
}

/** Registers this item's bounds under [key] for slide-to-pick. */
@Composable
fun Modifier.pickable(picks: PickRegistry, key: String): Modifier {
    DisposableEffect(key) { onDispose { picks.rects.remove(key) } }
    return this.onGloballyPositioned { picks.rects[key] = it.boundsInRoot() }
}

/**
 * The bar: its pill's [height], whether its places' names show ([labels]), whether there is a bar at
 * all ([pill]: not beside Browse's own column, where only the + is left), and the [gap] between the
 * current place's capsule and the pill's edge, the same on all sides.
 */
@Immutable
data class BarShape(
    val height: Dp = USUAL,
    val labels: Boolean = true,
    val pill: Boolean = true,
    val gap: Dp = Bar.usualGap(height),
) {
    /** How much taller than usual (or lower, below zero): what the room pages leave under them changes by. */
    val grown: Dp get() = height - USUAL

    companion object {
        /** The pill's height unless Developer sets another. */
        val USUAL = 60.dp
    }
}

/** The bar's shape, for what keeps clear of it and its + too: the jump menu, a new task's card. */
val LocalBarShape = compositionLocalOf { BarShape() }

/** How much taller than usual the bar is ([BarShape.grown]), for a page's fixed room under it: under a lower one it stays, for the selection bar too. */
@Composable
fun barGrown(): Dp = max(LocalBarShape.current.grown, 0.dp)

/** Bar geometry, in dp: the pill, and the + above its right end. */
object Bar {
    /** From the screen's sides: as far as the pages' own margins. */
    val edge = 16.dp

    fun height(shape: BarShape): Dp = shape.height

    /** The +: as tall as the bar usually is. */
    val plus = 60.dp

    /** The current place's capsule's height, [inset] inside the pill. */
    fun capsule(shape: BarShape): Dp = height(shape) - inset(shape) * 2

    /** A button's height: its capsule's, but never less than a finger needs. */
    fun button(shape: BarShape): Dp = max(capsule(shape), 48.dp)

    /** Around the capsule: above, below, and beside it where the first or the last place is the current one. */
    fun inset(shape: BarShape): Dp = shape.gap

    /** [inset] unless Developer sets another: 5 dp, less in a pill lower than 56 dp, down to 3 dp at [LOWEST]. In whole dp, as its slider. */
    fun usualGap(height: Dp): Dp = floor((3.dp + (height - LOWEST) / 4).coerceIn(3.dp, 5.dp).value).dp

    /** The widest gap Developer offers, where the pill has room for it ([widestGap]). */
    val WIDEST_GAP = 16.dp

    /** The widest gap a pill [height] high has room for, in whole dp: the capsule still holds the icon and, [line] high, its name (null: no names). */
    fun widestGap(height: Dp, line: Dp?): Dp {
        val need = if (line == null) iconBox else icon + nameGap + line
        return floor(((height - need) / 2).value).dp.coerceIn(usualGap(height), WIDEST_GAP)
    }

    /**
     * Where [count] buttons, and the capsule behind one, stand in a pill [width] wide: the first
     * and the last [inset] from its ends, neighbours overlapping by 8 dp. In a tall pill they
     * overlap more, to be as wide as the capsule is high: a narrower one couldn't have the pill's curve.
     * On the narrowest phones less, so each keeps 48 dp of its own.
     */
    fun cells(shape: BarShape, width: Dp, count: Int): BarCells {
        val room = width - inset(shape) * 2
        val cell = max(min((room + 8.dp * (count - 1)) / count, room - 48.dp * (count - 1)), capsule(shape))
        return BarCells(inset(shape), cell, (room - cell) / (count - 1))
    }

    /** The lowest pill Developer offers, a touch target's height, and the tallest. */
    val LOWEST = 48.dp
    val TALLEST = 84.dp

    /** An icon's box in the bar: this high, less where a low pill needs the room for the name below it. */
    val iconBox = 30.dp
    val icon = 26.dp

    /** Between an icon and its name. */
    val nameGap = 1.dp

    /**
     * The lowest pill whose names, [line] high, fit whole under their icons: [capsule]
     * with the smallest icon box. (At the usual height, names too tall for it shrink instead.)
     */
    fun lowest(line: Dp): Dp {
        val need = icon + nameGap + line
        // Below 56 dp the inset gives way too (see [inset]): height / 2 + 18 dp is left for the capsule.
        val low = if (need <= 46.dp) (need - 18.dp) * 2 else need + 10.dp
        return low.coerceIn(LOWEST, BarShape.USUAL)
    }

    val plusLift = 13.dp
    val cardPad = 6.dp

    /** The +'s bottom above the pill's. */
    fun plusRise(shape: BarShape): Dp = if (shape.pill) height(shape) + plusLift else 0.dp

    /** The top of the bar with its +, above the pill's bottom. */
    fun top(shape: BarShape): Dp = plusRise(shape) + plus

    @Composable
    fun bottom(): Dp = max(22.dp, WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding() + 12.dp)
}

/** The bar's places side by side: the first at [start], each [width] wide and [step] after the one before ([Bar.cells]). */
@Immutable
data class BarCells(val start: Dp, val width: Dp, val step: Dp) {
    fun left(i: Int): Dp = start + step * i

    /**
     * A button's width: its cell's, but never over a neighbour's by more than 8 dp, however wide a
     * tall pill's capsule is. So its icon stays in the middle of what a finger has of it, and long
     * names stay apart.
     */
    val button: Dp get() = min(width, step + 8.dp)

    /** Where button [i] begins: in the middle of its cell. */
    fun buttonLeft(i: Int): Dp = left(i) + (width - button) / 2
}

/**
 * Browse opening over the bar: [e] is the open fraction on the MENU curve (0: gone, 1: open), and
 * it has a content height between half and tall.
 */
@Stable
class BarCardState(private val scope: CoroutineScope) {
    var e by mutableFloatStateOf(0f)
    var shown by mutableStateOf<BarCard?>(null)
    var closing by mutableStateOf(false)

    /** Browse's content height (px), between [halfPx] and [tallPx]. */
    var browseH by mutableFloatStateOf(0f)
    var halfPx = 0f
    var tallPx = 0f
    var padPx = 0f
    var density = 1f
    var onClosed: () -> Unit = {}
    var motion = Motion()
    private var job: Job? = null

    /** How far it was open as the back gesture began; null: none runs. */
    private var held: Float? = null

    private fun run(targetE: Float, targetH: Float?, ms: Int, easing: Easing, after: () -> Unit = {}) {
        job?.cancel()
        held = null
        job = scope.launch {
            val e0 = e
            val h0 = browseH
            animate(0f, 1f, animationSpec = motion.tween(ms, easing = easing)) { t, _ ->
                e = lerpF(e0, targetE, t)
                if (targetH != null) browseH = lerpF(h0, targetH, t)
            }
            after()
        }
    }

    fun open(kind: BarCard) {
        closing = false
        if (shown == null || e == 0f) {
            shown = kind
            browseH = halfPx
        }
        run(1f, null, EnsydoTokens.duration.open, Ease.Menu)
    }

    /** Under the back gesture ([progress], 0 to 1): it starts to close, as far as a layer's peek; null: taken back. */
    fun back(progress: Float?) {
        if (shown == null || closing) return
        if (progress == null) {
            // It rests at one of its two heights, also when the gesture stopped it on its way.
            val rest = if (browseH - halfPx > tallPx - browseH) tallPx else halfPx
            run(1f, rest, EnsydoTokens.duration.move, Ease.Out)
        } else {
            job?.cancel()
            val from = held ?: e.also { held = it }
            e = from * lerpF(1f, PEEK_SCALE, progress)
        }
    }

    fun close() {
        if (shown == null || closing) return
        closing = true
        run(0f, null, EnsydoTokens.duration.open, Ease.Menu) { finishClose() }
    }

    /** Browse stands at its tall height. */
    val tall: Boolean get() = shown != null && browseH >= tallPx

    /** Browse to its tall height or back to half, without a finger (TalkBack's Expand and Collapse). */
    fun stand(tall: Boolean) {
        if (shown == null || closing) return
        run(1f, if (tall) tallPx else halfPx, EnsydoTokens.duration.move, Ease.Menu)
    }

    private fun finishClose() {
        shown = null
        closing = false
        onClosed()
    }

    /**
     * A finger flicked Browse up ([v] in px/s, + down): thrown further than its tall height it goes
     * there as fast as the lists would scroll, and gives back the speed it has left, for them to go
     * on with (MGk4MvrT). Else it settles as with [release], and there's nothing left.
     */
    suspend fun throwUp(v: Float, decay: DecayAnimationSpec<Float>): Float {
        if (shown == null || closing || v >= 0f) return v
        val room = (1f - e) * (browseH + padPx) + (tallPx - browseH)
        if (room < 0.5f) return v
        if (-decay.calculateTargetValue(0f, v) <= room) {
            release(v / 1000f)
            return 0f
        }
        job?.cancel()
        held = null
        var left = 0f
        // (At a list's own pace: without motion a list still scrolls on after a flick, so this does too.)
        val thrown = scope.launch(OwnPace) {
            var at = 0f
            AnimationState(0f, v).animateDecay(decay) {
                raise(value - at)
                at = value
                if (tallPx - browseH < 0.5f && e >= 1f) {
                    browseH = tallPx
                    left = velocity
                    cancelAnimation()
                }
            }
        }
        job = thrown
        // (A finger that takes hold of it on its way ends it, with nothing left.)
        thrown.join()
        return left
    }

    /** Up by [dy] (px, below 0): opened all the way first, then Browse to its tall height; returns what's left of it. */
    private fun raise(dy: Float): Float {
        var left = dy
        val full = browseH + padPx
        if (e < 1f && full > 0f) {
            val use = max(left, -(1f - e) * full)
            e = if (use > left) 1f else e - use / full
            left -= use
        }
        if (left < 0f && browseH < tallPx) {
            val use = max(left, -(tallPx - browseH))
            browseH = if (use > left) tallPx else browseH - use
            left -= use
        }
        return left
    }

    /** A finger's move (px, + down) on the card; returns what the card used. */
    fun dragBy(dy: Float): Float {
        if (shown == null || closing) return 0f
        job?.cancel()
        var left = dy
        if (left < 0f) {
            left = raise(left)
        } else if (left > 0f) {
            if (browseH > halfPx) {
                val use = min(left, browseH - halfPx)
                browseH -= use
                left -= use
            }
            val full = browseH + padPx
            if (left > 0f && e > 0f && full > 0f) {
                val use = min(left, e * full)
                e -= use / full
                left -= use
            }
        }
        return dy - left
    }

    /** A finger let go (v in px/ms, + down): settle on tall, half or closed (one step per flick). */
    fun release(v: Float) {
        if (shown == null || closing) return
        val y = (tallPx - browseH) + (1f - e) * (halfPx + padPx)
        val closedY = tallPx + padPx
        val target = settlePoint(y, v, listOf(0f, tallPx - halfPx, closedY), density)
        val ms = settleMs(target - y, v, density)
        if (target >= closedY - 0.5f) {
            closing = true
            run(0f, null, ms, Ease.Menu) { finishClose() }
        } else {
            run(1f, tallPx - target, ms, Ease.Menu)
        }
    }
}

/**
 * The bottom bar: the floating pill with five buttons and the gliding grey capsule, the + above
 * its right end, Browse over it and what the + grows (hold menu). Buttons 0–3 are the four
 * [places] (feature `views.phone-bar`), 4 is Browse. [current]: the index of the button whose
 * place shows, or null. A place tapped opens it ([onPlace]).
 * [here]: the place of the page itself, also while a card is open over it.
 */
@Composable
fun BarLayer(
    ui: Chrome,
    cards: BarCardState,
    current: Int?,
    barAlpha: Float,
    barSink: Float,
    onPlace: (BarChoice) -> Unit,
    onNewTask: () -> Unit,
    onHoldPick: (String) -> Unit,
    browse: @Composable () -> Unit,
    places: List<BarChoice> = BAR_PLACES,
    /** The + is there (not during a new device's first sync, which stands in for the page: the web's `adds`). */
    plus: Boolean = true,
    here: Int? = current,
    /** Sync failed: Browse carries a dot ([syncFailed], the web's browse-sync-dot). */
    syncDot: Boolean = false,
) {
    val motion = LocalMotion.current
    val c = LocalColors.current
    val density = LocalDensity.current
    val haptics = rememberHaptics()
    val barShape = LocalBarShape.current
    val barBottom = Bar.bottom()
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val w = constraints.maxWidth.toFloat()
        val h = constraints.maxHeight.toFloat()
        val px = density.density
        val edge = Bar.edge.value * px
        // (On a wide window the pill is as wide as a phone's, in the middle.)
        val pillSide = pillEdge(maxWidth, Bar.edge, ui.columns)
        val pillX = pillSide.value * px
        val pillH = Bar.height(barShape).value * px
        val bottomPx = barBottom.value * px
        val pillTop = h - bottomPx - pillH
        val pillBottom = h - bottomPx
        val cardOpen = cards.shown != null
        val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding().value * px
        cards.density = px
        cards.padPx = Bar.cardPad.value * px
        // Browse, a sheet from the screen's bottom edge: half shows its head and a few lists
        // ([browseHalf]); tall reaches 0.5rem under the status bar.
        cards.halfPx = browseHalf(h, status, px, density.fontScale, devValue(DevSwitches.BrowseHeight)) - cards.padPx
        cards.tallPx = max(cards.halfPx, h - status - 8f * px - cards.padPx)
        ui.picks.guard = if (cardOpen) Rect(0f, pillTop - Bar.plusLift.value * px, w, h) else Rect.Zero

        // Scrim under Browse and the hold menu; a tap on it closes them.
        val hold by animateFloatAsState(
            if (ui.holdMenu) 1f else 0f,
            motion.tween(if (ui.holdMenu) EnsydoTokens.duration.hold else EnsydoTokens.duration.close, easing = if (ui.holdMenu) Ease.Sheet else Ease.In),
            label = "hold",
        )
        if (cardOpen || hold > 0f) {
            val closeLabel = stringResource(R.string.close_menu)
            Box(
                Modifier
                    .fillMaxSize()
                    .graphicsLayer { alpha = max(cards.e, hold) }
                    .background(if (cardOpen) c.sheetScrim else c.barScrim)
                    .tap(role = null) {
                        ui.barCard = null
                        ui.holdMenu = false
                    }
                    .semantics { contentDescription = closeLabel },
            )
        }

        Box(
            Modifier
                .fillMaxSize()
                .overLayer {
                    alpha = barAlpha
                    translationY = barSink * 16.dp.toPx()
                },
        ) {
            // While + is dragged the bar gives way to its targets.
            // @feature:tasks.add-drag-plus
            val dragging by remember(ui) { derivedStateOf { ui.plus.at != null } }
            val away = animateFloatAsState(if (dragging) 0f else 1f, motion.tween(EnsydoTokens.duration.fade, easing = LinearEasing), label = "barAway")
            val gone = Modifier.overLayer { alpha = away.value }
            // The surface: shadow, fill and edge.
            val path = remember { Path() }
            if (barShape.pill) Canvas(Modifier.fillMaxSize().then(gone)) {
                drawIsland(c, path, Rect(pillX, pillTop, w - pillX, pillBottom), pillH / 2f)
            }

            // The pill's own row of buttons, with the capsule behind the current one.
            if (barShape.pill) BarButtons(
                ui = ui,
                cards = cards,
                current = current,
                places = places,
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(start = pillSide, end = pillSide, bottom = barBottom)
                    .fillMaxWidth()
                    .height(Bar.height(barShape))
                    .then(gone),
                onPlace = onPlace,
                here = here,
                syncDot = if (syncDot) c.island else null,
            )

            if (plus) PlusTargets(
                ui = ui,
                homeEnd = Bar.edge,
                homeBottom = barBottom + Bar.plusRise(barShape),
                size = Bar.plus,
                inboxBottom = if (barShape.pill) barBottom + (Bar.height(barShape) - Bar.plus) / 2 else barBottom,
                inboxHeight = Bar.plus,
            )
            if (plus) PlusButton(
                ui = ui,
                hidden = cardOpen,
                calm = !cardOpen && barAlpha == 1f,
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = Bar.edge, bottom = barBottom + Bar.plusRise(barShape)),
                onTap = onNewTask,
                onHoldPick = onHoldPick,
            )
        }

        // Browse: a bottom sheet over the bar, sliding up from the screen's bottom edge as it
        // opens, with the bottom sheets' corners
        // and colour. Outside the bar's layer: a dragged task fades the bar, not this sheet.
        if (cardOpen) {
            val r = EnsydoTokens.radius.sheet
            Box(
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .graphicsLayer { translationY = (cards.browseH + cards.padPx) * (1f - cards.e) }
                    .clip(RoundedCornerShape(topStart = r, topEnd = r))
                    .background(c.popover)
                    .testTag("browse-sheet"),
            ) {
                browse()
            }
        }

        if (hold > 0f || ui.holdMenu) {
            HoldMenu(
                ui = ui,
                g = hold,
                plusCenter = Offset(LocalColumns.current.browse.value * px + w - edge - Bar.plus.value * px / 2f, pillBottom - (Bar.plusRise(barShape) + Bar.plus / 2).value * px),
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = Bar.edge, bottom = barBottom + Bar.top(barShape) + 12.dp),
                onPick = { key ->
                    haptics.press()
                    ui.holdMenu = false
                    onHoldPick(key)
                },
            )
        }
    }
}

@Composable
private fun BarButtons(
    ui: Chrome,
    cards: BarCardState,
    current: Int?,
    places: List<BarChoice>,
    modifier: Modifier,
    onPlace: (BarChoice) -> Unit,
    here: Int? = null,
    /** Browse's sync dot, ringed in the pill's colour; null: none. */
    syncDot: Color? = null,
) {
    val motion = LocalMotion.current
    val c = LocalColors.current
    // A strip in the bar: Browse slid left (the list's sections); it takes the places' room.
    var strip by remember { mutableStateOf<BarStrip?>(null) }
    // More of Browse's sections than fit: the finger resting on the far cell brings the next ones
    // in, on the one next to Browse the ones it moved past (the web's strip scroll).
    val lit = ui.picks.lit
    LaunchedEffect(strip, lit) {
        val st = strip ?: return@LaunchedEffect
        val step = when (lit) {
            "$STRIP${st.shown.lastIndex}" -> if (st.more) 1 else 0
            "${STRIP}0" -> if (st.shift > 0) -1 else 0
            else -> 0
        }
        if (step == 0) return@LaunchedEffect
        delay(STRIP_REST_MS)
        strip = st.copy(shift = st.shift + step)
    }
    BoxWithConstraints(modifier) {
        val pillW = maxWidth
        val barShape = LocalBarShape.current
        val buttonH = Bar.button(barShape)
        val buttonY = (Bar.height(barShape) - buttonH) / 2
        val capsuleH = Bar.capsule(barShape)
        val buttons = places.size + 1
        val cells = Bar.cells(barShape, pillW, buttons)
        val bw = cells.width
        val browseLabel = stringResource(R.string.nav_browse)
        val names = places.map { placeLabel(it) } + browseLabel
        // A strip's names always show, so its cells keep the room for them where a bar without names has a wider gap.
        val named = barShape.copy(gap = min(barShape.gap, widestGap(barShape.height, labels = true)))
        val stripCells = Bar.cells(named, pillW, buttons)
        val namedH = Bar.capsule(named)
        val labelStyle = barLabelStyle(names, min(cells.button, stripCells.button) - LABEL_ROOM * 2, tall = namedH - Bar.icon - Bar.nameGap)
        val iconBox = (namedH - Bar.nameGap - barNameHeight(labelStyle)).coerceIn(Bar.icon, Bar.iconBox)
        // The capsule's ends, counted in buttons: a bar set to another size takes it along at once.
        val capL = remember { Animatable(0f) }
        val capR = remember { Animatable(0f) }
        var placed by remember { mutableStateOf(false) }
        val capAlpha by animateFloatAsState(
            when {
                current == null || strip != null -> 0f
                ui.holdMenu -> 0.6f
                else -> 1f
            },
            motion.tween(EnsydoTokens.duration.quick, easing = Ease.Out),
            label = "capsule",
        )
        LaunchedEffect(current) {
            if (current == null) return@LaunchedEffect
            val at = current.toFloat()
            if (!placed) {
                capL.snapTo(at)
                capR.snapTo(at)
                placed = true
                return@LaunchedEffect
            }
            // The stretchy glide (placeHere): the leading edge runs ahead, then both settle.
            val l0 = capL.value
            val r0 = capR.value
            val right = at > l0
            val midL = lerpF(l0, at, if (right) 0.225f else 0.775f)
            val midR = lerpF(r0, at, if (right) 0.775f else 0.225f)
            coroutineScope {
                launch {
                    capL.animateTo(midL, motion.tween(EnsydoTokens.duration.glideIn, easing = Ease.GlideA))
                    capL.animateTo(at, motion.tween(EnsydoTokens.duration.settle, easing = Ease.GlideB))
                }
                launch {
                    capR.animateTo(midR, motion.tween(EnsydoTokens.duration.glideIn, easing = Ease.GlideA))
                    capR.animateTo(at, motion.tween(EnsydoTokens.duration.settle, easing = Ease.GlideB))
                }
            }
        }
        Canvas(Modifier.fillMaxSize()) {
            if (capAlpha > 0f && placed) {
                val left = cells.start.toPx() + cells.step.toPx() * capL.value
                val right = cells.start.toPx() + cells.step.toPx() * capR.value + bw.toPx()
                drawRoundRect(
                    color = c.capsule.copy(alpha = capAlpha),
                    topLeft = Offset(left, Bar.inset(barShape).toPx()),
                    size = androidx.compose.ui.geometry.Size(right - left, capsuleH.toPx()),
                    cornerRadius = CornerRadius(capsuleH.toPx() / 2f),
                )
            }
        }
        val cardShown = cards.shown != null || ui.holdMenu
        // A task dragged onto Browse opens it to drop onto a list (tasks.move).
        val listDrop = ui.listDrop
        // Without the bar (the bulk bar replaces it) there's no Browse button to drop on.
        DisposableEffect(listDrop) { onDispose { listDrop.browseSlot = Rect.Zero } }
        // The places, then Browse.
        for (i in 0..places.size) {
            val place = places.getOrNull(i)
            val isCurrent = i == current
            val dim by animateFloatAsState(
                when {
                    strip != null && place != null -> 0f
                    cardShown && !isCurrent -> 0.6f
                    else -> 1f
                },
                motion.tween(EnsydoTokens.duration.move, easing = Ease.Out),
                label = "dim",
            )
            val label = names[i]
            val glyph = if (place == null) ListGlyph.Lucide(LucidePaths.Menu) else placeGlyph(place)
            BarButton(
                // @feature:views.phone-bar
                tag = if (place == null) "nav-browse" else "nav-slot-$i",
                label = label,
                labelStyle = labelStyle.takeIf { barShape.labels },
                iconBox = iconBox,
                current = isCurrent,
                glyph = glyph,
                ink = if (isCurrent) c.foreground else c.idleInk,
                picks = ui.picks,
                opensCard = place == null,
                dotRing = syncDot.takeIf { place == null },
                modifier = Modifier
                    .offset(x = cells.buttonLeft(i), y = buttonY)
                    .width(cells.button)
                    .height(buttonH)
                    .graphicsLayer { alpha = dim }
                    .then(
                        if (place == null) Modifier.onGloballyPositioned { listDrop.browseSlot = it.boundsInRoot() }.tipAnchor(Tips.BROWSE) else Modifier,
                    )
                    .guideAnchor(if (place == null) Guide.BROWSE else Guide.slot(if (place.kind == ChoiceKind.Inbox) GuideTask.INBOX else place.value)),
                onTap = {
                    when {
                        place == null -> ui.barCard = if (ui.barCard == BarCard.Browse) null else BarCard.Browse
                        // The place you're on, with Browse open over it: Browse closes and you stay.
                        ui.barCard != null && i == here -> ui.barCard = null
                        else -> {
                            ui.barCard = null
                            onPlace(place)
                        }
                    }
                },
                onHoldOpen = { ui.barCard = BarCard.Browse },
                onSlidePick = { key ->
                    Tips.learned("bar-slide")
                    ui.onPick(key)
                },
                // Browse slid left takes its strip even once held or open (it closes); the hold menu keeps its own gestures.
                onStripOpen = {
                    // (The list's last sections next to Browse, the earlier ones scrolling in.)
                    val items = ui.barSections?.items.orEmpty().asReversed()
                    if (place != null || ui.holdMenu || items.isEmpty()) {
                        false
                    } else {
                        ui.barCard = null
                        strip = BarStrip(items, places.size)
                        true
                    }
                },
                onStripEnd = { key ->
                    val picked = key?.removePrefix(STRIP)?.toIntOrNull()?.let { strip?.shown?.getOrNull(it) }
                    strip = null
                    if (picked != null) ui.barSections?.go?.invoke(picked.value)
                },
            )
        }
        strip?.let { st ->
            val lit = ui.picks.lit
            st.shown.forEachIndexed { k, choice ->
                val key = "$STRIP$k"
                StripCell(
                    choice = choice,
                    labelStyle = labelStyle,
                    room = stripCells.button - LABEL_ROOM * 2,
                    iconBox = iconBox,
                    lit = lit == key,
                    modifier = Modifier
                        .offset(x = stripCells.left(st.slots[k]), y = Bar.inset(named))
                        .width(stripCells.width)
                        .height(namedH)
                        .pickable(ui.picks, key),
                )
            }
        }
    }
}

/**
 * The sections of the list on screen for Browse slid left (the jump menu's, as [ChoiceKind.Section]
 * places, in the list's order), and [go], which scrolls to one by its part's key.
 */
@Immutable
class BarSections(val items: List<BarChoice>, val go: (String) -> Unit)

/** Keys of a strip's cells in [PickRegistry]. */
private const val STRIP = "strip:"

/** A strip in the bar, opened by Browse slid left: its [items] take the room of the bar's [places], the first next to Browse. */
@Immutable
private data class BarStrip(val items: List<BarChoice>, val places: Int, val shift: Int = 0) {
    /** The places' room, the one next to Browse first: one item each. */
    val slots: List<Int> = (0 until places).reversed().toList()

    /** The items in sight, nearest first: from [shift] on, one per slot. */
    val shown: List<BarChoice> get() = items.drop(shift).take(slots.size)

    /** Whether items lie beyond the far cell. */
    val more: Boolean get() = shift + slots.size < items.size
}

/** How long the finger rests on a strip's end before the next item scrolls in. */
private const val STRIP_REST_MS = 450L

/** A strip's place in the bar: drawn as a bar button, the one under the finger on the capsule. Its name always shows, up to [room] wide: sections share one icon. */
@Composable
private fun StripCell(choice: BarChoice, labelStyle: TextStyle, room: Dp, iconBox: Dp, lit: Boolean, modifier: Modifier) {
    val motion = LocalMotion.current
    val c = LocalColors.current
    val shown = remember { Animatable(0f) }
    LaunchedEffect(Unit) { shown.animateTo(1f, motion.tween(EnsydoTokens.duration.quick, easing = Ease.Out)) }
    val label = placeLabel(choice)
    Column(
        modifier
            .testTag("nav-strip-${choice.value}")
            .graphicsLayer { alpha = shown.value }
            .background(if (lit) c.capsule else Color.Transparent, CircleShape)
            .semantics(mergeDescendants = true) {
                contentDescription = label
                selected = lit
            },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(Modifier.height(iconBox), contentAlignment = Alignment.Center) {
            GlyphMark(placeGlyph(choice), if (lit) c.foreground else c.idleInk, Bar.icon)
        }
        Spacer(Modifier.height(Bar.nameGap))
        Txt(label, labelStyle, if (lit) c.foreground else c.idleInk, Modifier.widthIn(max = room))
    }
}

/** Beside a label: the buttons overlap 8 dp, so two long names next to each other keep 2 dp between them. */
private val LABEL_ROOM = 5.dp

/** The room beside a label at larger text sizes: 6 dp between two long names ("Routinen", "Übersicht"), so they don't read as one. */
private val LARGE_LABEL_ROOM = 7.dp

/** How far the places' names may shrink below their normal size to fit ("Demnächst" on a narrow phone). */
private const val LEAST_LABEL = 0.85f

/** Where shrinking a name to the bar's height stops, whatever the height. */
private const val LEAST_TALL = 0.4f

/** How high a name in [style] is drawn. Measured: more than its line height asks, by what the letters need. */
@Composable
fun barNameHeight(style: TextStyle = Type.bar): Dp {
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer()
    return remember(style, density) { with(density) { measurer.drawnHeight(style).toDp() } }
}

private fun TextMeasurer.drawnHeight(style: TextStyle) = measure("Ag", style, softWrap = false, maxLines = 1).size.height

/**
 * The bar labels' style: as large as the phone's text size asks, or, where the widest of [labels]
 * wouldn't fit in [room] then, as large as it fits, the same for all. A name too long at [LEAST_LABEL]
 * of the normal size doesn't count: it's cut either way. Never drawn taller than [tall].
 */
@Composable
private fun barLabelStyle(labels: List<String>, room: Dp, tall: Dp): TextStyle {
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer()
    return remember(labels, room, tall, density) {
        val scale = density.fontScale
        // How much of the style's size the names take to fit in [px] wide, the same for all.
        fun fitIn(px: Float) = labels.minOf { label ->
            val wide = measurer.measure(label, Type.bar, softWrap = false, maxLines = 1).size.width
            if (wide <= px || wide / scale * LEAST_LABEL > px) 1f else px / (wide + 1)
        }
        val px = with(density) { room.toPx() }
        val wide = when {
            scale > 1f -> {
                // The wider room only takes from what the phone's text size added, never from the normal size.
                val must = fitIn(px)
                maxOf(fitIn(px - with(density) { (LARGE_LABEL_ROOM - LABEL_ROOM).toPx() * 2 }), minOf(must, 1f / scale))
            }
            else -> fitIn(px)
        }
        fun sized(fit: Float) = if (fit == 1f) Type.bar else Type.bar.copy(fontSize = Type.bar.fontSize * fit, lineHeight = Type.bar.lineHeight * fit)
        // Large text sizes scale small letters more than large ones: a share too much, so step down to it.
        val tallPx = with(density) { tall.toPx() }
        var fit = wide
        while (fit > LEAST_TALL && measurer.drawnHeight(sized(fit)) > tallPx) fit *= 0.97f
        sized(fit)
    }
}

/**
 * One bar button: icon 26 in a 30 dp box ([iconBox]), an 11 sp label 1 dp below (none without
 * [labelStyle]: TalkBack still reads [label]); dips to 0.88 while pressed.
 * Browse ([opensCard]): press() on press; a hold (420 ms) or a slide up opens it under the finger,
 * sliding onto an item lights it (tick), letting go picks it. On a place a long press is a tap.
 */
@Composable
private fun BarButton(
    tag: String,
    label: String,
    labelStyle: TextStyle?,
    iconBox: Dp,
    /** The place shown now (TalkBack says so). */
    current: Boolean,
    glyph: ListGlyph,
    ink: Color,
    picks: PickRegistry,
    opensCard: Boolean,
    modifier: Modifier,
    onTap: () -> Unit,
    onHoldOpen: () -> Unit,
    onSlidePick: (String) -> Unit,
    /** Slid left: whether a strip opens there. */
    onStripOpen: () -> Boolean = { false },
    onStripEnd: (String?) -> Unit = {},
    /** A red dot by the icon's top right, ringed in this colour (Browse's when sync fails); null: none. */
    dotRing: Color? = null,
) {
    val motion = LocalMotion.current
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    val dip = remember { Animatable(1f) }
    val coords = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val tap by rememberUpdatedState(onTap)
    val holdOpen by rememberUpdatedState(onHoldOpen)
    val slidePick by rememberUpdatedState(onSlidePick)
    val stripOpen by rememberUpdatedState(onStripOpen)
    val stripEnd by rememberUpdatedState(onStripEnd)
    Column(
        modifier
            .onGloballyPositioned { coords[0] = it }
            .testTag(tag)
            .semantics(mergeDescendants = true) {
                role = Role.Tab
                selected = current
                contentDescription = label
                onClick(label = label) {
                    tap()
                    true
                }
            }
            .pointerInput(tag) {
                val holdMs = 420L
                val slop = 10.dp.toPx()
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    scope.launch { dip.animateTo(0.88f, motion.tween(EnsydoTokens.duration.quick, easing = Ease.Out)) }
                    if (opensCard) haptics.press()
                    val deadline = SystemClock.uptimeMillis() + holdMs
                    // 0: waiting (tap or hold), 1: card open under the finger, 2: dropped, 3: a strip
                    // in the bar (slid sideways)
                    var mode = 0
                    try {
                        while (true) {
                            val ev = if (mode == 0 && opensCard) {
                                withTimeoutOrNull(max(1L, deadline - SystemClock.uptimeMillis())) { awaitPointerEvent() }
                            } else {
                                awaitPointerEvent()
                            }
                            if (ev == null) {
                                mode = 1
                                haptics.tick()
                                holdOpen()
                                scope.launch { dip.animateTo(1f, motion.tween(EnsydoTokens.duration.move, easing = Ease.Out)) }
                                continue
                            }
                            val ch = ev.changes.firstOrNull { it.id == down.id } ?: break
                            val root = coords[0]?.localToRoot(ch.position) ?: ch.position
                            if (!ch.pressed) {
                                // The system took the touch (its up comes consumed): nothing opens or is picked.
                                if (ch.isConsumed) {
                                    if (mode == 1) picks.lit = null
                                    break
                                }
                                if (mode == 0) {
                                    tap()
                                } else if (mode == 1) {
                                    val key = picks.lit
                                    picks.lit = null
                                    if (key != null) slidePick(key)
                                } else if (mode == 3) {
                                    // Only a real let-go picks.
                                    val key = picks.lit.takeIf { ev.type == PointerEventType.Release }
                                    picks.lit = null
                                    mode = 2
                                    stripEnd(key)
                                }
                                break
                            }
                            if (mode == 0) {
                                val d = ch.position - down.position
                                if (abs(d.x) > slop || abs(d.y) > slop) {
                                    if (opensCard && -d.y > slop && abs(d.y) > abs(d.x)) {
                                        mode = 1
                                        haptics.tick()
                                        holdOpen()
                                    } else if (-d.x > abs(d.y) && stripOpen()) {
                                        mode = 3
                                        haptics.tick()
                                    } else {
                                        mode = 2
                                    }
                                }
                            }
                            // Held a moment before sliding (its card open): a slide left still takes
                            // the strip, so a slower second try works like the first (the web's).
                            if (mode == 1) {
                                val d = ch.position - down.position
                                if (-d.x > 2 * slop && abs(d.x) > abs(d.y) * 1.5f && stripOpen()) {
                                    mode = 3
                                    picks.lit = null
                                    haptics.tick()
                                }
                            }
                            if (mode == 1 || mode == 3) {
                                ch.consume()
                                val light = { key: String? ->
                                    if (key != picks.lit) {
                                        picks.lit = key
                                        if (key != null) haptics.tick()
                                    }
                                }
                                if (mode == 3) {
                                    picks.rest()
                                    light(picks.atX(root.x, STRIP))
                                } else {
                                    picks.slide(root) { light(picks.at(it)) }
                                }
                            }
                        }
                    } finally {
                        picks.rest()
                        // (A gesture taken away mid-strip, or cancelled, closes it without a pick.)
                        if (mode == 3) {
                            picks.lit = null
                            stripEnd(null)
                        }
                    }
                    scope.launch { dip.animateTo(1f, motion.tween(EnsydoTokens.duration.move, easing = Ease.Out)) }
                }
            },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(
            Modifier
                .height(iconBox)
                .graphicsLayer {
                    scaleX = dip.value
                    scaleY = dip.value
                },
            contentAlignment = Alignment.Center,
        ) {
            GlyphMark(glyph, ink, Bar.icon)
            // (Its look: the avatar's reply dot, in the destructive red; aria-hidden on the web.)
            // @feature:sync.status
            if (dotRing != null) {
                Box(
                    Modifier.align(Alignment.Center).offset(Bar.icon / 2, -Bar.icon / 2).size(12.dp).background(dotRing, CircleShape).padding(2.dp)
                        .background(LocalColors.current.destructive, CircleShape).testTag("browse-sync-dot"),
                )
            }
        }
        if (labelStyle != null) {
            Spacer(Modifier.height(Bar.nameGap))
            Txt(label, labelStyle, ink, Modifier.padding(horizontal = LABEL_ROOM))
        }
    }
}

/**
 * The + (FAB): 60 dp, the brand's solid blue with a 2 % white top, a 1 px rim, a near shadow and a
 * far brand-tinted one (faded out while a card shows). Pressed: scale 1.06 and 3 dp up, tick().
 * Tap: a new task's card; hold 450 ms: the hold menu; then slide onto a row and let go picks it.
 */
@Composable
private fun PlusButton(
    ui: Chrome,
    hidden: Boolean,
    calm: Boolean,
    modifier: Modifier,
    onTap: () -> Unit,
    onHoldPick: (String) -> Unit,
) {
    val motion = LocalMotion.current
    val c = LocalColors.current
    val haptics = rememberHaptics()
    var pressed by remember { mutableStateOf(false) }
    val up = pressed || ui.plusDemo.playing
    val p by animateFloatAsState(if (up) 1f else 0f, motion.tween(if (up) EnsydoTokens.duration.sink else EnsydoTokens.duration.move, easing = Ease.Out), label = "plus")
    val shadow by animateFloatAsState(if (hidden || ui.holdMenu) 0f else 1f, motion.tween(EnsydoTokens.duration.move), label = "plusShadow")
    val coords = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val tap by rememberUpdatedState(onTap)
    val holdPick by rememberUpdatedState(onHoldPick)
    val top = Ok.mix(Color.White, c.primary, 0.02f)
    val newTask = stringResource(R.string.new_task)
    val barShape = LocalBarShape.current
    val holdLabel = stringResource(R.string.header_add)
    LaunchedEffect(ui, haptics) {
        // A tick at each new place while it's dragged.
        snapshotFlow { (ui.plus.drop ?: ui.plus.slot) to ui.plus.over }.collect { (place, over) -> if ((place != null || over != null) && !ui.plusDemo.playing) haptics.tick() }
    }
    val grown = remember { Animatable(0f) }
    val grows = motion.tween<Float>(EnsydoTokens.duration.open, easing = Ease.Menu)
    LaunchedEffect(ui.plusAway, ui.plusGrows) {
        grown.snapTo(0f)
        if (ui.plusAway || !ui.plusGrows) return@LaunchedEffect
        try {
            grown.animateTo(1f, grows)
        } finally {
            ui.plusGrows = false
        }
    }
    PlusDemoPlays(ui, calm && !ui.holdMenu && !ui.cardOver && ui.sheet == null && ui.headerMenu == null && !ui.searchLifted, LocalDensity.current.density) { coords[0]?.takeIf { it.isAttached }?.boundsInRoot() }
    Box(
        modifier
            .size(Bar.plus)
            .onGloballyPositioned { coords[0] = it }
            .tipAnchor(Tips.PLUS)
            .guideAnchor(Guide.PLUS)
            .testTag("new-task")
            .semantics {
                role = Role.Button
                contentDescription = newTask
                onClick(label = newTask) {
                    tap()
                    true
                }
                // A screen reader's long press opens the picks too (the web's contextmenu on +).
                onLongClick(label = holdLabel) {
                    ui.holdMenu = true
                    true
                }
            }
            .pointerInput(Unit) {
                val slop = 10.dp.toPx()
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    haptics.tick()
                    pressed = true
                    val deadline = SystemClock.uptimeMillis() + 450L
                    var held = false
                    var moved = false
                    try {
                        while (true) {
                            val ev = if (!held && !moved) {
                                withTimeoutOrNull(max(1L, deadline - SystemClock.uptimeMillis())) { awaitPointerEvent() }
                            } else {
                                awaitPointerEvent()
                            }
                            if (ev == null) {
                                held = true
                                pressed = false
                                haptics.tick()
                                ui.holdMenu = true
                                continue
                            }
                            val ch = ev.changes.firstOrNull { it.id == down.id } ?: break
                            if (!ch.pressed) {
                                // @feature:tasks.add-drag-plus
                                val dragged = ui.plus.at != null
                                val inList = ui.plus.drop != null || ui.plus.slot != null
                                // The system took the touch (its up comes consumed): nothing is added or picked.
                                if (ch.isConsumed) {
                                    if (held) ui.picks.lit = null
                                    break
                                }
                                if (ui.plusLetGo()) {
                                    // (Added where it was dropped, or cancelled: PlusDrop.kt.)
                                    if (inList) ui.plusDemo.done()
                                    if (inList) Tips.learned("add-drag")
                                } else if (!held && (!moved || dragged)) {
                                    if (ui.plusTeaches) ui.plusDemo.tapped()
                                    if (ui.plusTeaches) Tips.slow("add-drag")
                                    tap()
                                } else if (held) {
                                    val key = ui.picks.lit
                                    ui.picks.lit = null
                                    if (key != null) {
                                        ui.holdMenu = false
                                        holdPick(key)
                                    }
                                }
                                break
                            }
                            if (!held && (ch.position - down.position).getDistance() > slop) moved = true
                            // Dragged into the list: where its task would go (PlusDrop.kt).
                            if (moved && ui.plusDrops) ui.plusMoved(ch, coords[0], down.position, density)
                            if (held) {
                                ch.consume()
                                val root = coords[0]?.localToRoot(ch.position) ?: ch.position
                                val key = ui.picks.at(root)?.takeIf { it.startsWith("add:") }
                                if (key != ui.picks.lit) {
                                    ui.picks.lit = key
                                    if (key != null) haptics.tick()
                                }
                            }
                        }
                    } finally {
                        // (Also when + goes from the screen under the finger.)
                        pressed = false
                        ui.plusEnd()
                    }
                }
            }
            // (The card has it: it was let go in the list. Back at once from there, else it grows in its corner.)
            .graphicsLayer {
                val s = if (ui.plusAway) 0f else if (ui.plusGrows) grown.value else 1f
                alpha = if (s == 0f) 0f else 1f
                scaleX = s
                scaleY = s
            }
            .plusFollows(ui)
            // (Inside the way it follows: larger, it would run ahead of the finger.)
            .graphicsLayer {
                val s = 1f + (PLUS_PRESSED - 1f) * p
                scaleX = s
                scaleY = s
                translationY = -PLUS_UP.dp.toPx() * p
            },
    ) {
        Canvas(Modifier.fillMaxSize()) {
            val r = size.minDimension / 2f
            drawShadowLayers(c.shadowPlusShort, Offset.Zero, size, r, alpha = shadow)
            drawCircle(Brush.verticalGradient(listOf(top, c.primary)), radius = r)
            drawCircle(c.ppLine, radius = r - 0.5f, style = Stroke(1f))
        }
        Ico(LucidePaths.Plus, c.onPrimary, Bar.plus / 2, stroke = 2.5f, modifier = Modifier.align(Alignment.Center))
    }
}

/**
 * AddHoldMenu: a 208 dp card above the +, rows of 48 dp (Section, Ask, Routine, Note, Task: the
 * task nearest the thumb), or what the page on screen adds ([Chrome.addHere]). It grows from the +'s circle to the card (320 ms sheet curve) and
 * shrinks back (220 ms), its rows visible from the first frames.
 */
@Composable
private fun HoldMenu(ui: Chrome, g: Float, plusCenter: Offset, modifier: Modifier, onPick: (String) -> Unit) {
    val c = LocalColors.current
    val density = LocalDensity.current
    // The +'s radius, which the card grows from.
    val plusR = Bar.plus / 2
    val coords = remember { arrayOfNulls<LayoutCoordinates>(1) }
    var bounds by remember { mutableStateOf(Rect.Zero) }
    // @feature:tasks.add-hold-menu
    val own = ui.addHere
    val rows = own?.map { Triple(it.key, it.label, it.icon) }
        ?: holdRows(ui.addSection != null).map { (key, label, icon) -> Triple(key, stringResource(label), icon) }
    Box(
        modifier
            // (A page's own are two words each: they keep their line with larger letters.)
            .width(if (own == null) 208.dp else 208.dp * density.fontScale.coerceIn(1f, 1.5f))
            .onGloballyPositioned {
                coords[0] = it
                bounds = it.boundsInRoot()
            }
            .drawBehindRect(g, bounds, plusCenter, plusR.value * density.density, density.density, c)
            .graphicsLayer {
                clip = true
                val r0 = plusR.toPx()
                val from = Rect(plusCenter.x - r0, plusCenter.y - r0, plusCenter.x + r0, plusCenter.y + r0)
                val rect = lerpRect(from.translate(-bounds.left, -bounds.top), Rect(0f, 0f, size.width, size.height), g)
                shape = RectShape(rect, lerpF(r0, 26.dp.toPx(), g))
                alpha = min(1f, g * 4f)
            },
    ) {
        Column(Modifier.padding(5.dp)) {
            Txt(
                stringResource(R.string.add_drag_hint),
                Type.body,
                c.mutedForeground,
                Modifier.padding(start = 14.dp, top = 10.dp, bottom = 8.dp),
            )
            rows.forEach { (key, label, icon) ->
                val lit = ui.picks.lit == key
                Row(
                    Modifier
                        .fillMaxWidth()
                        .height(48.dp)
                        .pickable(ui.picks, key)
                        .background(if (lit) c.capsule else Color.Transparent, CircleShape)
                        .tap { onPick(key) }
                        .padding(horizontal = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Ico(icon, c.foreground, 20.dp)
                    Spacer(Modifier.width(12.dp))
                    Txt(label, Type.rowSemibold.copy(fontSize = Type.input.fontSize), c.foreground, Modifier.testTag("hold-" + key.removePrefix("add:")))
                }
            }
        }
    }
}

/** The hold menu's surface: shadow and fill on the shape morphing from the +'s circle. */
private fun Modifier.drawBehindRect(g: Float, bounds: Rect, plusCenter: Offset, r0: Float, px: Float, c: EnsydoColors): Modifier =
    this.drawBehind {
        val from = Rect(plusCenter.x - r0, plusCenter.y - r0, plusCenter.x + r0, plusCenter.y + r0)
        val rect = lerpRect(from.translate(-bounds.left, -bounds.top), Rect(0f, 0f, size.width, size.height), g)
        val radius = lerpF(r0, 26f * px, g)
        drawShadowLayers(c.shadowFloat, rect.topLeft, rect.size, radius, alpha = g)
        drawRoundRect(c.popover, rect.topLeft, rect.size, CornerRadius(radius))
    }

/** A throw's pace whatever the animations' setting, as Compose's own flings have it. */
private object OwnPace : MotionDurationScale {
    override val scaleFactor: Float get() = 1f
}
