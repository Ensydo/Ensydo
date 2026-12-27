package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.unit.dp

/*
 * How the islands (the header's and the bottom bar) and the header that stays look, to try
 * (6XKp4yOX): set apart in one of six ways, and glass. All off, they're as ever.
 */

/**
 * An island's surface: its [color], its [shadow], whether it keeps its fine [edge], whether the
 * page's colour rises behind it ([veil]), how much of it is transparent ([clear], [glass]), what
 * a clear one looks like at its [worst], and the colours of what's [on] it.
 */
@Immutable
class IslandLook(val color: Color, val shadow: List<ShadowLayer>, val edge: Boolean, val veil: Boolean, val clear: Float, val glass: GlassLook, val worst: Color?, val on: EnsydoColors) {
    /** [ink], as strong as it takes to read on it. */
    fun ink(ink: Color) = if (worst == null) ink else ink.readOn(worst, on.foreground)

    companion object {
        internal fun of(apart: String?, glass: GlassLook?, c: EnsydoColors): IslandLook {
            val tone = Ok.mix(c.foreground, c.island, if (c.dark) 0.10f else 0.06f).readOn(c.mutedForeground, c.island)
            val color = if (apart == "A" || apart == "D") tone else c.island
            val shadow = when (apart) {
                "A" -> emptyList()
                "B", "D", "F" -> soft(c)
                "C" -> strong(c)
                "E" -> emptyList()
                else -> c.shadowIsland
            }
            val clear = if (glass == null) 0f else clearOn(color, c.foreground, glass.clear, glass.blur)
            val worst = if (glass == null || clear <= 0f) null else worst(color, c.foreground, clear, glass.blur)
            return IslandLook(
                color,
                shadow,
                edge = apart == null && glass == null,
                veil = apart == "E" || apart == "F",
                clear = clear,
                glass = glass ?: GlassLook(0f, 0.dp),
                worst = worst,
                on = if (worst == null) c else c.onGlass(worst),
            )
        }

        /** Wide and faint, no dark rim: the island floats a little. */
        private fun soft(c: EnsydoColors) = Color.Black.let { b ->
            listOf(ShadowLayer(2.dp, 10.dp, b.copy(alpha = if (c.dark) 0.30f else 0.06f)), ShadowLayer(8.dp, 36.dp, b.copy(alpha = if (c.dark) 0.45f else 0.14f)))
        }

        /** Close and dark, and far: it stands well above the rows. */
        private fun strong(c: EnsydoColors) = Color.Black.let { b ->
            listOf(ShadowLayer(3.dp, 8.dp, b.copy(alpha = if (c.dark) 0.55f else 0.20f)), ShadowLayer(12.dp, 36.dp, b.copy(alpha = if (c.dark) 0.70f else 0.28f)))
        }
    }
}

/** The islands' look on this device. */
@Composable
internal fun islandLook(): IslandLook {
    val c = LocalColors.current
    val apart = devPick(DevSwitches.Islands)
    val glass = if (devOn(DevSwitches.GlassIslands)) glassLook() else null
    return remember(c, apart, glass) { IslandLook.of(apart, glass, c) }
}

/** The island's shadow round [shape]; under a clear island only outside it, or it would darken what shows through. */
internal fun DrawScope.drawIslandShadow(look: IslandLook, shape: Path, area: Rect, radius: Float, alpha: Float = 1f) {
    if (look.clear <= 0f) drawShadowLayers(look.shadow, area.topLeft, area.size, radius, alpha)
    else clipPath(shape, ClipOp.Difference) { drawShadowLayers(look.shadow, area.topLeft, area.size, radius, alpha) }
}

/**
 * A bottom island's surface over [area], its corners [radius]: the shadow, the ground and the fine edge. The nav pill's,
 * which grows into its cards ([fill], [clear]), and what floats in its place ([islandPill]).
 */
internal fun DrawScope.drawIsland(look: IslandLook, c: EnsydoColors, pane: Pane?, path: Path, area: Rect, radius: Float, fill: Color = look.color, clear: Float = look.clear) {
    path.rewind()
    path.addRoundRect(RoundRect(area, CornerRadius(radius)))
    drawIslandShadow(look, path, area, radius)
    drawGlass(pane, path, area, fill, clear)
    if (look.edge) drawRoundRect(
        color = if (c.dark) c.islandEdge else c.ppLine,
        topLeft = Offset(area.left + 0.5f, area.top + 0.5f),
        size = Size(area.width - 1f, area.height - 1f),
        cornerRadius = CornerRadius(radius - 0.5f),
        style = Stroke(1f),
    )
}

/** The nav pill's surface for another bar in its place, [Bar.bottom] above the screen's bottom edge; [behind]: the pages, for a glass one. */
@Composable
internal fun Modifier.islandPill(look: IslandLook, behind: GlassSource?): Modifier {
    val c = LocalColors.current
    val pane = rememberPane(behind, look.glass.blur, c.background)
    val below = Bar.bottom()
    return pane(pane).drawWithCache {
        val path = Path()
        onDrawBehind {
            if (look.veil) drawVeil(c.background, size.height + below.toPx(), size.height / 2f, -VEIL.toPx(), 1f)
            drawIsland(look, c, pane, path, Rect(Offset.Zero, size), size.height / 2f)
        }
    }
}

/** How far past an island the page's colour behind it goes. */
internal val VEIL = 36.dp

/** Where the veil's colour is how strong: solid at the screen's edge, easing out (a straight ramp shows where it ends). */
private val EASED = floatArrayOf(1f, 0.92f, 0.74f, 0.5f, 0.26f, 0.08f, 0f)

/** [color] from solid at [from] to nothing at [to], eased. */
internal fun fade(color: Color, from: Float, to: Float) = Brush.verticalGradient(
    *Array(EASED.size) { i -> (i / (EASED.size - 1f)).let { at -> (if (to >= from) at else 1f - at) to color.copy(alpha = color.alpha * EASED[i]) } }.also { if (to < from) it.reverse() },
    startY = minOf(from, to),
    endY = maxOf(from, to),
)

/** The page's [color] from the screen's top or bottom [edge], fading out from [solid] to [end], [alpha] of it. */
internal fun DrawScope.drawVeil(color: Color, edge: Float, solid: Float, end: Float, alpha: Float) {
    if (alpha <= 0f) return
    val top = minOf(edge, end)
    drawRect(fade(color, solid, end), Offset(0f, top), Size(size.width, maxOf(edge, end) - top), alpha.coerceAtMost(1f))
}

/** What shows behind the header that stays: its ground is [clear] by that much, [blur]red, and [faded] out below its title. */
@Immutable
internal class ThroughLook(val faded: Boolean, val clear: Float, val glass: GlassLook)

/** The header that stays without the page's round corners: a straight edge, and nothing shows through. */
internal const val THROUGH_STRAIGHT = "E"

/** What the switch says; null: nothing does (off, only a straight edge, or another header). */
@Composable
internal fun throughLook(t: HeaderTones?): ThroughLook? {
    val pick = devPick(DevSwitches.HeaderThrough)
    val set = glassLook()
    val clear = devValue(DevSwitches.GlassClear) / 100f
    if (t == null || pick == null || pick == THROUGH_STRAIGHT) return null
    return remember(pick, set, clear, t) {
        when (pick) {
            // Only see-through: as clear as it's set, blurred nowhere.
            "A" -> ThroughLook(false, clearOn(t.surface, t.ink, clear, 0.dp), GlassLook(clear, 0.dp))
            "B" -> ThroughLook(false, clearOn(t.surface, t.ink, set.clear, set.blur), set)
            "C" -> ThroughLook(true, 0f, GlassLook(0f, 0.dp))
            else -> ThroughLook(true, clearOn(t.surface, t.ink, set.clear, set.blur), set)
        }
    }
}

/** A header's ground over [area] in [color], solid to [solid] and gone at [area]'s bottom, the blur with it. */
internal fun DrawScope.drawFaded(pane: Pane?, area: Rect, solid: Float, color: Color, clear: Float) {
    val out = fade(Color.Black, solid, area.bottom)
    if (pane != null && clear > 0f) drawIntoCanvas { canvas ->
        canvas.saveLayer(area, Paint())
        with(pane) { draw(area) }
        drawRect(out, area.topLeft, area.size, blendMode = BlendMode.DstIn)
        canvas.restore()
    } else pane?.rest()
    drawRect(fade(color.copy(alpha = 1f - clear), solid, area.bottom), area.topLeft, area.size)
}
