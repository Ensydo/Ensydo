package com.ensydo.nativeapp.ui

import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlin.math.cbrt
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin

/** OKLab / OKLCH to sRGB and back (Björn Ottosson's formulas), clipped to the sRGB gamut. */
object Ok {
    fun lab(l: Float, a: Float, b: Float, alpha: Float = 1f): Color {
        val l_ = l + 0.3963377774f * a + 0.2158037573f * b
        val m_ = l - 0.1055613458f * a - 0.0638541728f * b
        val s_ = l - 0.0894841775f * a - 1.2914855480f * b
        val ll = l_ * l_ * l_
        val mm = m_ * m_ * m_
        val ss = s_ * s_ * s_
        val r = 4.0767416621f * ll - 3.3077115913f * mm + 0.2309699292f * ss
        val g = -1.2684380046f * ll + 2.6097574011f * mm - 0.3413193965f * ss
        val bl = -0.0041960863f * ll - 0.7034186147f * mm + 1.7076147010f * ss
        return Color(encode(r), encode(g), encode(bl), alpha.coerceIn(0f, 1f))
    }

    fun lch(l: Float, c: Float, hue: Float, alpha: Float = 1f): Color {
        val h = Math.toRadians(hue.toDouble())
        return lab(l, c * cos(h).toFloat(), c * sin(h).toFloat(), alpha)
    }

    private fun encode(x: Float): Float {
        val c = x.coerceIn(0f, 1f)
        return if (c <= 0.0031308f) 12.92f * c else 1.055f * c.pow(1f / 2.4f) - 0.055f
    }

    private fun decode(x: Float): Float = if (x <= 0.04045f) x / 12.92f else ((x + 0.055f) / 1.055f).pow(2.4f)

    fun toLab(c: Color): FloatArray {
        val r = decode(c.red)
        val g = decode(c.green)
        val b = decode(c.blue)
        val l = cbrt(0.4122214708f * r + 0.5363325363f * g + 0.0514459929f * b)
        val m = cbrt(0.2119034982f * r + 0.6806995451f * g + 0.1073969566f * b)
        val s = cbrt(0.0883024619f * r + 0.2817188376f * g + 0.6299787005f * b)
        return floatArrayOf(
            0.2104542553f * l + 0.7936177850f * m - 0.0040720468f * s,
            1.9779984951f * l - 2.4285922050f * m + 0.4505937099f * s,
            0.0259040371f * l + 0.7827717662f * m - 0.8086757660f * s,
        )
    }

    /** `oklab(from c calc(l + dl) a b)`: only the lightness moves. */
    fun shiftL(c: Color, dl: Float): Color {
        val x = toLab(c)
        return lab(x[0] + dl, x[1], x[2])
    }

    /** `color-mix(in oklab, a pa, b)` for opaque colours. */
    fun mix(a: Color, b: Color, pa: Float): Color {
        val x = toLab(a)
        val y = toLab(b)
        return lab(x[0] * pa + y[0] * (1 - pa), x[1] * pa + y[1] * (1 - pa), x[2] * pa + y[2] * (1 - pa))
    }
}

/** One layer of a CSS box-shadow (no spread). */
data class ShadowLayer(val dy: Dp, val blur: Dp, val color: Color)

/** The web app's colour tokens (routes/layout.css, kit.css, tints.css) for white and the dark page. */
@Immutable
class EnsydoColors(val dark: Boolean) {
    val background = if (dark) Color(37, 37, 40) else Color.White
    val foreground = if (dark) Ok.lch(0.94f, 0.003f, 286f) else Ok.lch(0.145f, 0f, 0f)
    val popover = if (dark) Ok.shiftL(background, 0.04f) else background
    val taskCard = if (dark) Ok.mix(Color(46, 46, 49), background, 0.78f) else Color.White
    val accent = Ok.shiftL(background, if (dark) 0.07f else -0.027f)
    val muted = if (dark) Ok.shiftL(background, 0.06f) else accent
    val mutedForeground = if (dark) Ok.lch(0.7f, 0.01f, 286f) else Ok.lch(0.556f, 0f, 0f)
    val rowMeta = if (dark) Ok.lch(0.7f, 0.01f, 286f) else Ok.lch(0.55f, 0.008f, 286f)
    val subtleForeground = mutedForeground.copy(alpha = 0.7f)
    val border = if (dark) Color.White.copy(alpha = 0.09f) else Ok.shiftL(background, -0.077f)
    val sidebarAccent = Ok.shiftL(background, if (dark) 0.07f else -0.074f)
    val fillQuiet = foreground.copy(alpha = 0.06f)
    val outline = foreground.copy(alpha = 0.10f)
    val state = if (dark) Ok.lch(0.9f, 0.01f, 260f) else Ok.lch(0.3f, 0.01f, 260f)
    val stateForeground = background
    val selection = state.copy(alpha = 0.07f)
    val primary = Color(if (dark) 0xFF0067C9 else 0xFF0275E2)
    val primaryText = Color(if (dark) 0xFF53A0FF else 0xFF0066C8)
    val onPrimary = Color.White
    val destructive = if (dark) Ok.lch(0.704f, 0.191f, 22.216f) else Ok.lch(0.577f, 0.245f, 27.325f)
    val info = if (dark) Ok.lch(0.707f, 0.165f, 254.6f) else Ok.lch(0.546f, 0.245f, 262.9f)

    /** Bottom sheets' scrim (the app runs with the lighter "glass" scrim in light). */
    val sheetScrim = Color.Black.copy(alpha = if (dark) 0.5f else 0.12f)

    /** Bar cards' scrim (`bg-scrim/60`). */
    val barScrim = Color.Black.copy(alpha = if (dark) 0.30f else 0.10f)

    /** The veil over the list while a task card is open (page darkened 14 % / 34 % at 0.625). */
    val veil = Color.Black.copy(alpha = if (dark) 0.2125f else 0.0875f)

    /** The nav pill's and header pill's fill. */
    val island = if (dark) Ok.mix(foreground, popover, 0.03f) else background
    val islandEdge = if (dark) Ok.mix(Color.White, island, 0.07f) else foreground.copy(alpha = 0.06f)
    val ppLine = foreground.copy(alpha = 0.06f)
    val idleInk = Ok.mix(foreground, popover, if (dark) 0.8f else 0.65f)
    val capsule = Ok.mix(foreground, popover, if (dark) 0.10f else 0.05f)

    /** The task card's band under its content. */
    val band = Color.Black.copy(alpha = if (dark) 0.10f else 0.03f)
    val tile = foreground.copy(alpha = 0.05f)
    val grip = mutedForeground.copy(alpha = 0.30f)

    // Tailwind 4 colours the app uses by name.
    val amber500 = Ok.lch(0.769f, 0.188f, 70.08f)
    val red500 = Ok.lch(0.637f, 0.237f, 25.331f)
    val blue500 = Ok.lch(0.623f, 0.214f, 259.815f)
    val sky = if (dark) Ok.lch(0.685f, 0.169f, 237.323f) else Ok.lch(0.588f, 0.158f, 241.966f)

    val shadowFloat = if (dark) {
        listOf(ShadowLayer(1.dp, 2.dp, Color.Black.copy(alpha = 0.45f)), ShadowLayer(10.dp, 24.dp, Color.Black.copy(alpha = 0.27f)))
    } else {
        listOf(ShadowLayer(1.dp, 2.dp, Color.Black.copy(alpha = 0.12f)), ShadowLayer(10.dp, 20.dp, Color.Black.copy(alpha = 0.11f)))
    }
    val shadowIsland = if (dark) {
        listOf(ShadowLayer(1.dp, 2.dp, Color.Black.copy(alpha = 0.36f)), ShadowLayer(8.dp, 24.dp, Color.Black.copy(alpha = 0.216f)))
    } else {
        listOf(ShadowLayer(1.dp, 2.dp, Color.Black.copy(alpha = 0.096f)), ShadowLayer(8.dp, 24.dp, Color.Black.copy(alpha = 0.088f)))
    }
    val shadowPlus = listOf(
        ShadowLayer(1.dp, 2.dp, Color.Black.copy(alpha = 0.336f)),
        ShadowLayer(8.dp, 24.dp, Ok.mix(primary, Color.Black, 0.6f).copy(alpha = 0.308f)),
    )

    fun priority(p: Int): Color? = when (p) {
        3 -> red500
        2 -> amber500
        1 -> blue500
        else -> null
    }

    /** A list's, area's or tag's stored colour (`blue`, `hue:200`, `hue:200:soft`) as its icon colour. */
    fun tint(stored: String?): Color {
        val t = parseTint(stored) ?: return if (dark) Ok.lch(0.64f, 0.15f, 255f) else Ok.lch(0.6f, 0.17f, 255f)
        val i = ((t.first / 5) % 72 + 72) % 72
        val l = if (dark) TintTable.darkL[i] else TintTable.lightL[i]
        val c = if (dark) TintTable.darkC[i] else TintTable.lightC[i]
        return Ok.lch(l, c * t.second, t.first.toFloat())
    }

    private fun parseTint(stored: String?): Pair<Int, Float>? {
        if (stored.isNullOrBlank()) return null
        if (stored.startsWith("hue:")) {
            val parts = stored.split(":")
            val hue = parts.getOrNull(1)?.toIntOrNull() ?: return null
            return hue to if (parts.getOrNull(2) == "soft") 0.45f else 1f
        }
        return PALETTE[stored]
    }

    companion object {
        private val PALETTE = mapOf(
            "red" to (25 to 1f), "orange" to (50 to 1f), "amber" to (75 to 1f), "yellow" to (100 to 1f),
            "lime" to (125 to 1f), "green" to (145 to 1f), "emerald" to (165 to 1f), "teal" to (185 to 1f),
            "cyan" to (210 to 1f), "sky" to (235 to 1f), "blue" to (255 to 1f), "indigo" to (275 to 1f),
            "violet" to (290 to 1f), "purple" to (305 to 1f), "magenta" to (330 to 1f), "pink" to (350 to 1f),
            "rose" to (5 to 1f), "sand" to (75 to 0.45f), "sage" to (145 to 0.45f), "slate" to (235 to 0.45f),
            "mauve" to (320 to 0.45f), "gray" to (285 to 0.08f),
        )
    }
}

val LocalColors = staticCompositionLocalOf { EnsydoColors(false) }

/**
 * The design tokens that aren't colours or type, named after the web app's custom properties
 * (`--radius-*`, `--duration-*`, control sizes). Every screen reads its radii, durations and
 * shared sizes here; a later change swaps this object for one generated from the web app's CSS.
 * Colours are [EnsydoColors] (light and dark), the type scale is [Type], the curves are [Ease].
 */
object EnsydoTokens {
    object radius {
        val row = 8.dp
        val tile = 10.dp
        val control = 12.dp
        val item = 14.dp
        val card = 18.dp
        val popover = 22.dp
        val sheet = 26.dp
    }

    /** Milliseconds. */
    object duration {
        const val quick = 120
        const val popUp = 128
        const val menuOut = 140
        const val fade = 150
        const val glideIn = 158
        const val sink = 160
        const val tick = 170
        const val settle = 192
        const val menuIn = 200
        const val cardFade = 210
        const val close = 220
        const val haptic = 230
        const val move = 240
        const val wash = 250
        const val open = 260
        const val enter = 300
        const val hold = 320
        const val cardExit = 330
        const val cardPlus = 340
        const val veilIn = 380
        const val ride = 420
        const val flash = 1000
        const val tickDelay = 60
    }

    object size {
        val sheetHandle = 20.dp
    }
}

/** The motion curves (lib/motion/tokens.ts). */
object Ease {
    val Out: Easing = CubicBezierEasing(0.33f, 1f, 0.68f, 1f)
    val InOut: Easing = CubicBezierEasing(0.65f, 0f, 0.35f, 1f)
    val Sheet: Easing = CubicBezierEasing(0.32f, 0.72f, 0f, 1f)
    val In: Easing = CubicBezierEasing(0.4f, 0f, 1f, 1f)
    val Pop: Easing = CubicBezierEasing(0.34f, 1.56f, 0.64f, 1f)
    val Menu: Easing = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
    val CssEaseOut: Easing = CubicBezierEasing(0f, 0f, 0.58f, 1f)
    val CssEaseInOut: Easing = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)
    val GlideA: Easing = CubicBezierEasing(0.4f, 0f, 1f, 1f)
    val GlideB: Easing = CubicBezierEasing(0f, 0f, 0.2f, 1f)
    val LateFade: Easing = CubicBezierEasing(0.55f, 0f, 0.85f, 0.35f)
    val Wash: Easing = CubicBezierEasing(0.3f, 0f, 0.2f, 1f)
    val RowFade: Easing = CubicBezierEasing(0.5f, 0f, 0.6f, 1f)
    val SearchFade: Easing = CubicBezierEasing(0.42f, 0f, 1f, 1f)
    val SpringBack: Easing = CubicBezierEasing(0.2f, 0f, 0f, 1f)
}

/** The app's four haptics (lib/haptics.ts), on the same Android constants as the web app's native shell. */
class Haptics(private val view: View) {
    fun tick() {
        view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
    }

    fun press() {
        view.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
    }

    fun confirm() {
        view.performHapticFeedback(
            if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.CONTEXT_CLICK,
        )
    }

    fun thud() = tick()
}

@Composable
fun rememberHaptics(): Haptics {
    val view = LocalView.current
    return remember(view) { Haptics(view) }
}

/** Type scale (16 px root on phones). Inter isn't bundled (only woff2 exists): the system sans stands in. */
object Type {
    private val centred = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None)
    private fun s(size: Float, line: Float, weight: Int = 400, spacing: Float = 0f) = TextStyle(
        fontSize = size.sp,
        lineHeight = line.sp,
        fontWeight = FontWeight(weight),
        letterSpacing = spacing.em,
        lineHeightStyle = centred,
    )

    val title = s(24f, 32f, 650, -0.02f)
    val pillTitle = s(24f, 32f, 600, -0.02f)
    val section = s(17f, 24f, 600)
    val cardTitle = s(16.5f, 22.7f)
    val rowTitle = s(16f, 22f)
    val input = s(16f, 22f)
    val sheetTitle = s(16f, 22f, 600)
    val row = s(15f, 20f)
    val rowMedium = s(15f, 20f, 500)
    val rowSemibold = s(15f, 20f, 600)
    val body = s(14f, 20f)
    val meta = s(13f, 20f)
    val rowMeta = s(12.5f, 16f)
    val xs = s(12f, 16f)
    val label = s(12f, 16f, 600)
    val bar = s(11f, 12.1f, 500)
}

/**
 * Draws a CSS-like multi-layer box shadow for a rounded rect: each layer is the shape drawn with
 * a transparent fill and a shadow layer, so only the shadow shows. CSS blur b is about a
 * Gaussian sigma of b/2; Android's shadow radius r is sigma ≈ 0.577 r + 0.5, hence 0.87 b.
 */
fun DrawScope.drawShadowLayers(
    layers: List<ShadowLayer>,
    topLeft: Offset,
    size: Size,
    radius: Float,
    alpha: Float = 1f,
    up: Boolean = false,
) {
    if (alpha <= 0.001f || size.width <= 0f || size.height <= 0f) return
    drawIntoCanvas { canvas ->
        val paint = Paint()
        val fp = paint.asFrameworkPaint()
        fp.isAntiAlias = true
        fp.color = android.graphics.Color.TRANSPARENT
        for (l in layers) {
            val c = l.color.copy(alpha = l.color.alpha * alpha.coerceIn(0f, 1f))
            val dy = l.dy.toPx() * if (up) -1f else 1f
            fp.setShadowLayer((l.blur.toPx() * 0.87f).coerceAtLeast(0.5f), 0f, dy, c.toArgb())
            canvas.drawRoundRect(
                topLeft.x, topLeft.y, topLeft.x + size.width, topLeft.y + size.height, radius, radius, paint,
            )
        }
    }
}

@Composable
fun EnsydoTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val colors = remember(dark) { EnsydoColors(dark) }
    CompositionLocalProvider(LocalColors provides colors, content = content)
}

fun lerpF(a: Float, b: Float, t: Float) = a + (b - a) * t
