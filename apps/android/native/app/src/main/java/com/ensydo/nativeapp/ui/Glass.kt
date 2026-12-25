package com.ensydo.nativeapp.ui

import android.os.Build
import android.view.ViewTreeObserver
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionOnScreen
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import kotlin.math.ceil
import kotlin.math.floor

/*
 * Glass, to try (6XKp4yOX; DevSwitches.GlassIslands, GlassSheets and what shows behind the header):
 * a surface that's part transparent, with what's behind it blurred by the platform (RenderEffect,
 * Android 12 on; no library). What's behind is drawn into a layer of its own ([glassSource]); a pane
 * draws that layer again under itself, moved into place and blurred. Off, none of it is there.
 */

/** Whether this Android can blur. */
internal fun canBlur() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

/** What's left of the transparency where nothing blurs: text would lie on text. */
private const val UNBLURRED = 0.25f

/** How clear glass is (0 to 1) and how far it blurs (0: not at all), as set on this device. */
data class GlassLook(val clear: Float, val blur: Dp)

@Composable
internal fun glassLook(): GlassLook {
    val clear = devValue(DevSwitches.GlassClear) / 100f
    val blur = devValue(DevSwitches.GlassBlur).dp
    return if (blur > 0.dp && !canBlur()) GlassLook(clear * UNBLURRED, 0.dp) else GlassLook(clear, blur)
}

/** How much of the text's colour a full page of text has once it's blurred this far (well over what one has); less far, up to all of it. */
private const val BUSY = 0.35f
private val EVEN = 16.dp

/** The most [surface] looks like its own text's [ink]: [clear] by that much, over a page full of text, [blur]red, with [scrim] on that. */
internal fun worst(surface: Color, ink: Color, clear: Float, blur: Dp, scrim: Color = Color.Transparent): Color {
    val page = lerp(surface, ink, lerp(1f, BUSY, (blur / EVEN).coerceIn(0f, 1f)))
    return lerp(surface, scrim.compositeOver(page), clear)
}

/** [wanted] transparency of [surface], as far as [ink] still reads on it at its [worst]. (Quieter text gets stronger instead: [EnsydoColors.onGlass].) */
internal fun clearOn(surface: Color, ink: Color, wanted: Float, blur: Dp, scrim: Color = Color.Transparent): Float {
    var clear = wanted
    while (clear > 0f && contrast(ink, worst(surface, ink, clear, blur, scrim)) < READS) clear -= 0.01f
    return clear.coerceAtLeast(0f)
}

/** What lies behind a pane: something to draw, and where (null: nowhere now) and how large it is on the screen. */
interface Behind {
    val at: Offset?
    val scale: Float get() = 1f

    fun DrawScope.paint()
}

/** How much larger or smaller than laid out this is on the screen: a page or a sheet shrinks under the back gesture. */
private fun LayoutCoordinates.scaleOnScreen(): Float = ((localToScreen(Offset(FAR, 0f)) - localToScreen(Offset.Zero)).getDistance() / FAR).takeIf { it > 0f } ?: 1f

private const val FAR = 1000f

/** Content that's kept in a [layer] as it's drawn ([glassSource]), for the panes over it. */
@Stable
class GlassSource internal constructor(internal val layer: GraphicsLayer) : Behind {
    var place: LayoutCoordinates? = null
    override val at get() = place?.takeIf { it.isAttached }?.positionOnScreen()
    override val scale get() = place?.takeIf { it.isAttached }?.scaleOnScreen() ?: 1f
    override fun DrawScope.paint() {
        if (!layer.isReleased && layer.size != IntSize.Zero) drawLayer(layer)
    }
}

/** The whole app under a sheet; null: sheets aren't glass. */
internal val LocalAppBehind = staticCompositionLocalOf<GlassSource?> { null }

/** A backdrop while a pane needs one ([on]). */
@Composable
internal fun rememberGlassSource(on: Boolean): GlassSource? {
    if (!on || !canBlur()) return null
    val layer = rememberGraphicsLayer()
    return remember(layer) { GlassSource(layer) }
}

/** Whether something with this look needs what's behind it. */
@Composable
internal fun blurs() = glassLook().blur > 0.dp

/** Draws its content through [b]'s layer. (Scrolling draws nothing here again: the rows are layers in it.) */
internal fun Modifier.glassSource(b: GlassSource?): Modifier = if (b == null) this else onGloballyPositioned { b.place = it }.drawWithContent {
    b.layer.record { this@drawWithContent.drawContent() }
    drawLayer(b.layer)
}

/**
 * A blurred look at what's [behind]: where [Modifier.pane] is, drawn by [drawPane]. The rows behind
 * move without anything here being drawn again, and a blurred layer isn't updated for them, so it's
 * recorded again before each frame the window draws (one draw call; it asks for no frame itself).
 */
@Stable
internal class Pane(private val layer: GraphicsLayer, private val density: Density, private val direction: LayoutDirection, blur: Dp) {
    var behind: Behind? = null
    /** Under what's behind, where that is transparent, and over it (a sheet's scrim). */
    var ground = Color.Transparent
    var over = Color.Transparent
    var place: LayoutCoordinates? = null
    private var area: Rect? = null

    /** Blurred with what's around it, or its edge would be its own colours pulled out. */
    private val around = with(density) { blur.roundToPx() }

    init {
        val r = with(density) { blur.toPx() }
        layer.renderEffect = BlurEffect(r, r, TileMode.Clamp)
    }

    fun refresh() {
        val a = area ?: return
        val b = behind ?: return
        val on = place?.takeIf { it.isAttached } ?: return
        val here = on.positionOnScreen()
        val own = on.scaleOnScreen()
        val there = b.at ?: return
        if (layer.isReleased) return
        val left = floor(a.left).toInt() - around
        val top = floor(a.top).toInt() - around
        val size = IntSize(ceil(a.right).toInt() + around - left, ceil(a.bottom).toInt() + around - top)
        layer.topLeft = IntOffset(left, top)
        layer.record(density, direction, size) {
            drawRect(ground)
            // (What this is drawn in may be scaled: undone here, or what's behind would shrink with it.)
            translate((there.x - here.x) / own - left, (there.y - here.y) / own - top) {
                scale(b.scale / own, Offset.Zero) { with(b) { paint() } }
            }
            if (over.alpha > 0f) drawRect(over)
        }
    }

    /** What's behind [area], blurred; false: there's nothing to show. */
    fun DrawScope.draw(area: Rect): Boolean {
        if (area.width <= 0f || area.height <= 0f || behind?.at == null) {
            this@Pane.area = null
            return false
        }
        this@Pane.area = area
        refresh()
        drawLayer(layer)
        return true
    }

    /** Nothing of it shows now, so nothing is recorded. */
    fun rest() {
        area = null
    }
}

/** A pane over [behind]; null when that's null or nothing blurs. */
@Composable
internal fun rememberPane(behind: Behind?, blur: Dp, ground: Color, over: Color = Color.Transparent): Pane? {
    if (behind == null || blur <= 0.dp || !canBlur()) return null
    val layer = rememberGraphicsLayer()
    val density = LocalDensity.current
    val direction = LocalLayoutDirection.current
    val pane = remember(layer, density, direction, blur) { Pane(layer, density, direction, blur) }
    SideEffect {
        pane.behind = behind
        pane.ground = ground
        pane.over = over
    }
    val view = LocalView.current
    DisposableEffect(view, pane) {
        val each = ViewTreeObserver.OnPreDrawListener { pane.refresh(); true }
        view.viewTreeObserver.addOnPreDrawListener(each)
        onDispose { view.viewTreeObserver.removeOnPreDrawListener(each) }
    }
    return pane
}

/** Where [p] is drawn. */
internal fun Modifier.pane(p: Pane?): Modifier = if (p == null) this else onGloballyPositioned {
    p.place = it
    p.refresh()
}

/** [shape] (within [area]) in [color], [clear] of it transparent, over the blurred [pane]; with none, over what's there. */
internal fun DrawScope.drawGlass(pane: Pane?, shape: Path, area: Rect, color: Color, clear: Float) {
    if (clear <= 0f) {
        pane?.rest()
        drawPath(shape, color)
        return
    }
    // (Nothing to blur yet: solid, or what's there would show sharp for a frame.)
    var shows = true
    if (pane != null) clipPath(shape) { shows = with(pane) { draw(area) } }
    drawPath(shape, if (shows) color.copy(alpha = color.alpha * (1f - clear)) else color)
}

/** How much smaller a sheet's picture of the app is: it's blurred anyway. */
private const val SMALLER = 4

/** For how many frames a sheet waits for the app to be drawn. */
private const val WAIT = 30

private class Shot(private val image: ImageBitmap, override val at: Offset, private val size: IntSize) : Behind {
    override fun DrawScope.paint() = drawImage(image, dstSize = this@Shot.size)
}

/**
 * The app as it was when this came up: a sheet is a window of its own, and one window's layer
 * isn't drawn live in another's. Null until it's there (a frame or two). Taken again when the theme
 * ([ground]) turns under it.
 */
@Composable
internal fun rememberShot(of: GlassSource?, ground: Color): Behind? {
    if (of == null) return null
    val layer = rememberGraphicsLayer()
    val density = LocalDensity.current
    val direction = LocalLayoutDirection.current
    var shot by remember(of, ground) { mutableStateOf<Behind?>(null) }
    val first = remember(of) { ground }
    LaunchedEffect(of, ground) {
        // (The app is drawn in its new colours first.)
        if (ground != first) repeat(2) { withFrameNanos {} }
        // (Up with the page itself, before that was drawn at all: it's there within a frame or two.)
        var frames = 0
        while ((of.at == null || of.layer.size == IntSize.Zero) && frames++ < WAIT) withFrameNanos {}
        val at = of.at ?: return@LaunchedEffect
        val size = of.layer.size
        if (size == IntSize.Zero) return@LaunchedEffect
        layer.record(density, direction, IntSize((size.width / SMALLER).coerceAtLeast(1), (size.height / SMALLER).coerceAtLeast(1))) {
            drawRect(ground)
            scale(1f / SMALLER, Offset.Zero) { with(of) { paint() } }
        }
        shot = Shot(layer.toImageBitmap(), at, size)
    }
    return shot
}

