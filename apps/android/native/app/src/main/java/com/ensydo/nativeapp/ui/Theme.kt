package com.ensydo.nativeapp.ui

import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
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
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.ui.tokens.DarkColors
import com.ensydo.nativeapp.ui.tokens.DarkPages
import com.ensydo.nativeapp.ui.tokens.DarkTints
import com.ensydo.nativeapp.ui.tokens.DarkShadows
import com.ensydo.nativeapp.ui.tokens.Easings
import com.ensydo.nativeapp.ui.tokens.LightShadows
import com.ensydo.nativeapp.ui.tokens.MotionDurations
import com.ensydo.nativeapp.ui.tokens.MotionEasings
import com.ensydo.nativeapp.ui.tokens.Veil
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.LightColors
import com.ensydo.nativeapp.ui.tokens.LightPages
import com.ensydo.nativeapp.ui.tokens.LightTints
import com.ensydo.nativeapp.ui.tokens.TintTone
import com.ensydo.nativeapp.ui.tokens.LineHeights
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.tokens.TextSizes
import kotlin.math.cbrt
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin

/** OKLab / OKLCH to sRGB and back (Björn Ottosson's formulas), clipped to the sRGB gamut. */
/** WCAG's contrast of two opaque colours, 1 to 21. */
internal fun contrast(a: Color, b: Color): Float {
    val x = a.luminance() + 0.05f
    val y = b.luminance() + 0.05f
    return maxOf(x, y) / minOf(x, y)
}

/** Small text's least contrast (WCAG AA), and large text's and icons'. */
internal const val READS = 4.5f
internal const val SHOWS = 3f

/** This colour, moved towards [to] only as far as it takes to reach [least] against [ground]. */
internal fun Color.readOn(ground: Color, to: Color, least: Float = READS): Color {
    var by = 0f
    var ink = this
    while (contrast(ink, ground) < least && by < 1f) {
        by = (by + 0.04f).coerceAtMost(1f)
        ink = Ok.mix(to, this, by)
    }
    return ink
}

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

    /** `color-mix(in oklab, a pa, b)` for opaque colours. */
    fun mix(a: Color, b: Color, pa: Float): Color {
        val x = toLab(a)
        val y = toLab(b)
        return lab(x[0] * pa + y[0] * (1 - pa), x[1] * pa + y[1] * (1 - pa), x[2] * pa + y[2] * (1 - pa))
    }
}

/**
 * The theme's colours on the page colour [page] (Settings › Appearance, synced: `lightBackground` /
 * `darkBackground`): [LightPages] / [DarkPages], generated from layout.css's html[data-light-bg] /
 * html[data-dark-bg]. A name this version doesn't know (a newer app's), or none: the default, as the web.
 */
internal fun pageTokens(dark: Boolean, page: String?): com.ensydo.nativeapp.ui.tokens.EnsydoColors =
    (if (dark) DarkPages else LightPages).let { it[page] ?: if (dark) DarkColors else LightColors }

/** One layer of a CSS box-shadow (no spread). */
data class ShadowLayer(val dy: Dp, val blur: Dp, val color: Color)

/** How much nearer the text the quiet texts are on a tint ([EnsydoColors.onTint]). */
private const val TINT_QUIET = 0.25f
/** Text on a light fill in either theme: the light theme's foreground. */
private val DARK_INK = LightColors.foreground

/**
 * The colours the screens read, light or dark. Every colour that has a CSS token comes from the generated
 * [LightColors] / [DarkColors] (tokens/Tokens.kt, from the web app's CSS); what has none is composed from
 * those (the phone's island, capsule, band, tile) or is a Tailwind palette colour the web names directly
 * (priorities), never a hand-copied value.
 */
@Immutable
class EnsydoColors(val dark: Boolean, private val page: String? = null, private val ground: Color? = null, private val under: Under? = null) {
    private val t = pageTokens(dark, page)

    /** What items with a surface of their own lie on: they are a step lighter than it, white on grey in the light and a lighter grey in the dark (docs/design.md). */
    enum class Under { Page, Sheet }

    /** These colours on a page of [item]s: in the light it's grey, so white items show without an outline. */
    val greyPage by lazy(LazyThreadSafetyMode.NONE) { EnsydoColors(dark, page, ground = if (dark) t.background else t.cardsColumn, under = Under.Page) }

    /** The same for a sheet of [item]s. */
    val greySheet by lazy(LazyThreadSafetyMode.NONE) { EnsydoColors(dark, page, ground = if (dark) t.popover else t.cardsColumn, under = Under.Sheet) }

    /** These colours on the plain page or sheet. */
    val plain by lazy(LazyThreadSafetyMode.NONE) { if (under == null) this else EnsydoColors(dark, page) }

    /** Whether this is [greyPage] or [greySheet]. */
    val onGrey get() = under != null

    /** An item's surface on [greyPage] or [greySheet]; on a plain sheet the quiet fill. */
    val item = when (under) {
        null -> t.fillQuiet
        Under.Page -> t.cardsCard
        Under.Sheet -> if (dark) Ok.mix(t.foreground, t.popover, 0.07f) else t.cardsCard
    }

    /** These colours on the tinted surface [fill] (ListGroups): the quiet and coloured texts as much stronger as they need to read there. */
    fun onTint(fill: Color) = EnsydoColors(dark, page, ground = fill)

    /** These colours on glass that looks like [worst] at its worst: the quiet and coloured texts as strong as that takes. */
    fun onGlass(worst: Color) = EnsydoColors(dark, page, ground = worst, under)

    private fun quiet(ink: Color) = if (ground == null) ink else Ok.mix(t.foreground, ink, TINT_QUIET).readOn(ground, t.foreground)

    val background = if (under == Under.Page && !dark) t.cardsColumn else t.background
    val foreground = t.foreground
    val popover = if (under == Under.Sheet && !dark) t.cardsColumn else t.popover
    val taskCard = t.card
    /** A board's cards and columns with View options › Cards (`--cards-card`, `--cards-column`). */
    val cardsCard = t.cardsCard
    val cardsColumn = t.cardsColumn
    val accent = t.accent
    val muted = t.muted
    // The picked segment of a segmented control (`.segment-on`).
    val segmentOn = t.segmentOn
    val mutedForeground = quiet(t.mutedForeground)
    val subtleForeground = t.subtleForeground
    val border = t.border
    /** A task's fill when its list has no colour (`bg-neutral-solid`). */
    val neutralSolid = t.neutralSolid
    /** The side panel beside a page on a wide window (`--sidebar`). */
    val sidebar = t.sidebar
    val sidebarAccent = t.sidebarAccent
    val fillQuiet = t.fillQuiet
    val outline = t.outline
    /** A field's edge (`--input`); routines' empty days in the dark. */
    val input = t.input
    val state = t.state
    val stateForeground = t.stateForeground
    val selection = t.selection
    /** A found word's mark (`bg-highlight`, search). */
    val highlight = t.highlight
    val primary = t.primary
    val primaryText = t.primaryText
    // A link to a task, as a chip (the web's `.task-link`, layout.css): the accent 11 % over the page, the muted foreground 12 % when done or unknown.
    val chip = primary.copy(alpha = 0.11f)
    val chipQuiet = t.mutedForeground.copy(alpha = 0.12f)
    val onPrimary = t.primaryForeground
    val destructive = t.destructive
    /** Text and icons on [destructive]: the dark theme's red is too light for white. */
    val onDestructive = inkOn(t.destructive)
    val destructiveSoft = t.destructiveSoft
    val success = t.success
    val info = t.info
    /** A row's details, a step quieter than other secondary text (`.row-details`, layout.css). */
    val rowDetails = quiet(t.rowDetails)
    /** How much of their text's colour a row's detail icons have: a step more on a group's surface, where 70 % is too faint. */
    val detailIcon = if (ground == null) 0.7f else 0.8f

    /** An overdue date's text and today's: [destructive] and [info], as readable on a group's surface. */
    val lateText = if (ground == null) t.destructive else t.destructive.readOn(ground, t.foreground)
    val todayText = if (ground == null) t.info else t.info.readOn(ground, t.foreground)

    /** Bottom sheets' scrim. */
    val sheetScrim = t.scrim

    /** Bar cards' scrim (`bg-scrim/60`). */
    val barScrim = t.scrim.copy(alpha = t.scrim.alpha * 0.6f)

    /** The veil over the phone list while a task card is open (`.row-veil`: the page darkened, at what shows of the rows). */
    val veil = Color.Black.copy(alpha = (if (dark) Veil.darkenDark else Veil.darkenLight) * (1f - Veil.rows))

    // Native-only: the phone's nav pill and header pill have no CSS token with the default look
    // (islands are a data-islands variant), so they are composed from the generated colours.
    val island = if (dark) Ok.mix(foreground, popover, 0.03f) else t.background
    val islandEdge = if (dark) Ok.mix(Color.White, island, 0.07f) else foreground.copy(alpha = 0.06f)
    val ppLine = foreground.copy(alpha = 0.06f)

    /** The white ring of a colour picker's swatch and hue thumb (`ColorSwatches.svelte`'s `border-white`), in both themes. */
    val swatchRing = Color.White
    /** A device link's QR code, dark on white in both themes (`DeviceLinkPanel.svelte`'s `bg-white`): cameras read that best. */
    val qrLight = Color.White
    val qrDark = Color.Black
    val idleInk = Ok.mix(foreground, popover, if (dark) 0.8f else 0.65f)
    val capsule = Ok.mix(foreground, popover, if (dark) 0.10f else 0.05f)

    /** The task card's band under its content (native-only, composed). */
    val band = Color.Black.copy(alpha = if (dark) 0.10f else 0.03f)
    /** A new task's Add and start another, beside its solid ✓ (native-only, composed). */
    val again = Ok.mix(primary, t.card, if (dark) 0.33f else 0.175f)
    val tile = foreground.copy(alpha = 0.05f)
    val grip = mutedForeground.copy(alpha = 0.30f)

    // Tailwind 4 colours the web names directly in its priority flags (no CSS token).
    val warning = t.warning
    val today = t.today

    // A routine without a colour (kit.css `--habit-neutral`): its marks and the ink on them.
    val routineNeutral = t.habitNeutral
    val routineNeutralOn = t.habitNeutralOn

    val amber500 = Ok.lch(0.769f, 0.188f, 70.08f)
    /** A favourite's star (native-only, composed): dark enough for the light sheet. */
    val star = if (dark) Ok.lch(0.814f, 0.16f, 73.8f) else Ok.lch(0.707f, 0.156f, 67f)
    val red500 = Ok.lch(0.637f, 0.237f, 25.331f)
    val blue500 = Ok.lch(0.623f, 0.214f, 259.815f)

    // The smart views' icons (lists.ts `VIEW_COLOURS`, Tailwind 4): Anytime teal-600 / teal-500,
    // Someday stone-500 / stone-400.
    val anytime = if (dark) Ok.lch(0.704f, 0.14f, 182.503f) else Ok.lch(0.6f, 0.118f, 184.704f)
    val someday = if (dark) Ok.lch(0.709f, 0.01f, 56.259f) else Ok.lch(0.553f, 0.013f, 58.071f)

    /** The Notes view's icon (`VIEW_COLOURS.notes`: sky-600 / sky-500). */
    val notesView = if (dark) Ok.lch(0.685f, 0.169f, 237.323f) else Ok.lch(0.588f, 0.158f, 241.966f)

    /** The Menu swipe's layer (lib/swipe.ts `bg-slate-500`; data, as the web's eslint exception says). */
    val slate500 = Ok.lch(0.554f, 0.046f, 257.417f)

    // Pinned's own colour (group-look.ts: violet-600 / violet-400 for the name, violet-500 for the pin); data, as the web's eslint exception says.
    val violet500 = Ok.lch(0.606f, 0.25f, 292.717f)

    /** An attachment's badge by its kind (`attachment-kind.ts` `TINT`, Tailwind 4; data, as the web's eslint exception says), and its white label. */
    fun attachmentTint(kind: String): Color = when (kind) {
        "image" -> Ok.lch(0.685f, 0.169f, 237.323f) // sky-500
        "drawing" -> Ok.lch(0.656f, 0.241f, 354.308f) // pink-500
        "video" -> violet500
        "pdf" -> red500
        "audio" -> Ok.lch(0.705f, 0.213f, 47.604f) // orange-500
        "text" -> slate500
        "doc" -> Ok.lch(0.546f, 0.245f, 262.881f) // blue-600
        "sheet" -> Ok.lch(0.596f, 0.145f, 163.225f) // emerald-600
        "slides" -> Ok.lch(0.646f, 0.222f, 41.116f) // orange-600
        "zip" -> amber500
        else -> Ok.lch(0.552f, 0.016f, 285.938f) // zinc-500
    }
    val onAttachmentTint = Color.White

    /** A document's page on its card, white in both themes (AttachmentList.svelte's `bg-white text-zinc-800`, its drawn lines zinc-700/300, a sheet's cells emerald; data, as the web's eslint exception says). */
    val paper = Color.White
    val paperInk = Ok.lch(0.274f, 0.006f, 286.033f) // zinc-800
    val paperTitle = Ok.lch(0.37f, 0.013f, 285.885f) // zinc-700
    val paperLine = Ok.lch(0.871f, 0.006f, 286.286f) // zinc-300
    val paperGrid = Ok.lch(0.905f, 0.093f, 164.15f) // emerald-200
    val paperHead = Ok.lch(0.95f, 0.052f, 163.051f) // emerald-100

    /** A video tile's play button and length (`bg-scrim`). */
    val mediaScrim = t.scrim

    /** What's drawn on [mediaScrim] and over a picture (`text-white`): white in both themes. */
    val mediaInk = Color.White
    val pinnedName = if (dark) Ok.lch(0.702f, 0.183f, 293.541f) else Ok.lch(0.541f, 0.281f, 293.009f)

    /** layout.css `--shadow-float`. */
    val shadowFloat = (if (dark) DarkShadows.float else LightShadows.float).map { ShadowLayer(it.y, it.blur, it.color) }

    // Native-only: the islands' lighter shadow and the + button's tinted one are not in the default CSS
    // (islands.css, press.css variants); no token to read.
    val shadowIsland = if (dark) {
        listOf(ShadowLayer(1.dp, 2.dp, Color.Black.copy(alpha = 0.36f)), ShadowLayer(8.dp, 24.dp, Color.Black.copy(alpha = 0.216f)))
    } else {
        listOf(ShadowLayer(1.dp, 2.dp, Color.Black.copy(alpha = 0.096f)), ShadowLayer(8.dp, 24.dp, Color.Black.copy(alpha = 0.088f)))
    }
    val shadowPlus = listOf(
        ShadowLayer(1.dp, 2.dp, Color.Black.copy(alpha = 0.336f)),
        ShadowLayer(8.dp, 24.dp, Ok.mix(primary, Color.Black, 0.6f).copy(alpha = 0.308f)),
    )

    /** The +'s in the new navigation: it ends in the gap above the bar ([Bar.plusLift]), so none of it falls on the bar. */
    val shadowPlusShort = listOf(shadowPlus[0], shadowPlus[1].copy(dy = 3.dp, blur = 8.dp))

    /** What reads on [fill]: white, or on a light fill (less than 3:1 with white) a near-black. */
    fun inkOn(fill: Color): Color = if (1.05f / (fill.luminance() + 0.05f) >= 3f) Color.White else DARK_INK

    fun priority(p: Int): Color? = when (p) {
        3 -> red500
        2 -> amber500
        1 -> blue500
        else -> null
    }

    /** A list's, area's or tag's stored colour (`blue`, `hue:200`, `hue:200:soft`) as its icon colour (the generated tints' fill). */
    fun tint(stored: String?): Color = tintTone(stored).fill

    /** A stored colour's tones (fill, ink, the colours on them); no colour is the default blue. */
    fun tintTone(stored: String?): TintTone {
        val parsed = parseTint(stored)
        val strength = parsed?.second ?: Strength.Vivid
        val map = if (dark) {
            when (strength) { Strength.Soft -> DarkTints.soft; Strength.Gray -> DarkTints.gray; Strength.Vivid -> DarkTints.vivid }
        } else {
            when (strength) { Strength.Soft -> LightTints.soft; Strength.Gray -> LightTints.gray; Strength.Vivid -> LightTints.vivid }
        }
        val hue = if (parsed == null) 255 else ((parsed.first / 5 * 5) % 360 + 360) % 360
        return map.getValue(hue)
    }

    /** A stored colour that names a tint (null and unknown names don't): a routine without one is [routineNeutral]. */
    fun hasTint(stored: String?): Boolean = parseTint(stored) != null

    /** A stored colour's tones, or null for none or one this app doesn't know (the calendar's neutral task, an event's blue). */
    fun tone(stored: String?): TintTone? = if (hasTint(stored)) tintTone(stored) else null

    /** A stored colour's ink for what the phone draws itself, a notification's accent (`accent`, snapshot.ts); none for gray. */
    fun accentInk(stored: String?): Color? = if (parseTint(stored)?.second in listOf(null, Strength.Gray)) null else tintTone(stored).ink

    private enum class Strength { Vivid, Soft, Gray }

    private fun parseTint(stored: String?): Pair<Int, Strength>? {
        if (stored.isNullOrBlank()) return null
        if (stored.startsWith("hue:")) {
            val parts = stored.split(":")
            val hue = parts.getOrNull(1)?.toIntOrNull() ?: return null
            return hue to if (parts.getOrNull(2) == "soft") Strength.Soft else Strength.Vivid
        }
        return PALETTE[stored]
    }

    companion object {
        /** The palette's names in the picker's order (`colors.ts` `PALETTE`). */
        val palette: List<String> get() = PALETTE.keys.toList()

        private val PALETTE = mapOf(
            "red" to (25 to Strength.Vivid), "orange" to (50 to Strength.Vivid), "amber" to (75 to Strength.Vivid),
            "yellow" to (100 to Strength.Vivid), "lime" to (125 to Strength.Vivid), "green" to (145 to Strength.Vivid),
            "emerald" to (165 to Strength.Vivid), "teal" to (185 to Strength.Vivid), "cyan" to (210 to Strength.Vivid),
            "sky" to (235 to Strength.Vivid), "blue" to (255 to Strength.Vivid), "indigo" to (275 to Strength.Vivid),
            "violet" to (290 to Strength.Vivid), "purple" to (305 to Strength.Vivid), "magenta" to (330 to Strength.Vivid),
            "pink" to (350 to Strength.Vivid), "rose" to (5 to Strength.Vivid), "sand" to (75 to Strength.Soft),
            "sage" to (145 to Strength.Soft), "slate" to (235 to Strength.Soft), "mauve" to (320 to Strength.Soft),
            "gray" to (285 to Strength.Gray),
        )
    }
}

val LocalColors = staticCompositionLocalOf { EnsydoColors(false) }

/**
 * What the generated tokens (tokens/Tokens.kt) have no counterpart for, plus the names the screens use for
 * the ones they have: radii, durations and shared sizes. Colours are [EnsydoColors], type is [Type],
 * the curves are [Ease].
 */
object EnsydoTokens {
    object radius {
        /** Where two rows of a group meet (ui/ListGroups.kt). */
        val segment = Radii.radiusItem
        val row = Radii.radiusMd
        val tile = Radii.radiusLg
        val control = Radii.radiusControl
        /** A bordered choice in a sheet (rounded-surface). */
        val surface = Radii.radiusSurface
        val item = Radii.radiusXl
        val card = Radii.radius2xl
        val popover = Radii.radius3xl
        /** The phone's island and search card (rounded-4xl); a bottom sheet is [Radii.radiusSheet]. */
        val island = Radii.radius4xl
        val sheet = Radii.radiusSheet
        /** A calendar's colour swatch: the web's rounded-xs (Tailwind's own 0.125rem, no token of ours). */
        val swatch = 2.dp
    }

    /** Milliseconds. Those lib/motion/tokens.ts has (the web's own source) are generated; the rest are literals inside the web's components and motion contracts, no token: native-only. */
    object duration {
        const val quick = MotionDurations.fade
        const val popUp = 128
        const val menuOut = 140
        const val fade = 150
        const val glideIn = 158
        const val sink = 160
        const val tick = 170
        const val settle = 192
        const val menuIn = 200
        const val cardFade = 210
        const val close = MotionDurations.sheetOut
        const val haptic = 230
        const val move = MotionDurations.move
        const val wash = MotionDurations.doneWash
        const val open = MotionDurations.sheet
        const val enter = 300
        const val hold = 320
        const val cardExit = 330
        const val cardPlus = 340
        const val veilIn = MotionDurations.morph
        const val ride = 420
        const val flash = 1000
        const val tickDelay = 60
    }

    object size {
        /** The bottom sheet's grab handle (native-only: the web's is part of its own component). */
        val sheetHandle = 20.dp
    }
}

/** The motion curves: Out, InOut, Sheet, Pop (CSS --ease-*) and In (lib/motion/tokens.ts) are generated; the rest are literals in the web's components, no token (native-only). */
object Ease {
    val Out: Easing = Easings.easeOut
    val InOut: Easing = Easings.easeInOut
    val Sheet: Easing = Easings.easeSheet
    val In: Easing = MotionEasings.easeIn
    val Pop: Easing = Easings.easePop
    val Menu: Easing = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
    val CssEaseOut: Easing = CubicBezierEasing(0f, 0f, 0.58f, 1f)
    val CssEaseInOut: Easing = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)
    val GlideA: Easing = MotionEasings.easeIn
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
/**
 * How tall a line of [style] is at the text size: from its font's size, as Compose sets it (Android
 * grows small sizes more than large ones, so a line height scaled by itself would come out lower).
 */
@Composable
fun lineOf(style: TextStyle): Dp = with(LocalDensity.current) { style.fontSize.toDp() } * (style.lineHeight.value / style.fontSize.value)

/**
 * How much taller a line of [style] is at the phone's (and the app's) text size than at the normal
 * one: what stands beside a first line (a check box, a chevron) grows its room by it, so it stays
 * at the line's middle at any text size. 0 at the normal size.
 */
@Composable
fun lineGrowth(style: TextStyle): Dp = lineOf(style) - style.lineHeight.value.dp

object Type {
    private val centred = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None)
    private fun s(size: TextUnit, line: TextUnit, weight: FontWeight = FontWeights.fontNormal, spacing: Float = 0f) = TextStyle(
        fontSize = size,
        lineHeight = line,
        fontWeight = weight,
        letterSpacing = spacing.em,
        lineHeightStyle = centred,
    )

    // Sizes, weights and (where the CSS names one) line heights are generated; the other line heights and
    // the 17 / 16.5 sizes (the phone's section and card titles) are native-only.
    val title = s(TextSizes.text2xl, LineHeights.text2xl, FontWeight(650), -0.02f)
    val section = s(17.sp, LineHeights.textBase, FontWeights.fontSemibold)
    /** A section's or group's name in a list, Today, Upcoming and boards, at the web's size, with no line after it (docs/decisions/section-headings-without-a-line.md). */
    val listSection = s(TextSizes.textSection, 26.sp, FontWeight(650), -0.015f)
    val cardTitle = s(16.5.sp, 22.7.sp)
    val rowTitle = s(TextSizes.textBody, 22.sp)
    val input = s(TextSizes.textBody, 22.sp)
    /** A name typed as a title beside its icon (the web's Input `title-lg`: New routine's name). */
    val titleInput = s(TextSizes.textXl, LineHeights.textXl, FontWeights.fontSemibold)
    val sheetTitle = s(TextSizes.textBody, 22.sp, FontWeights.fontSemibold)
    /** A time wheel's rows (TimeWheel's `text-2xl` on a phone), the picked one semibold */
    val wheel = s(TextSizes.text2xl, LineHeights.text2xl)
    val wheelPicked = s(TextSizes.text2xl, LineHeights.text2xl, FontWeights.fontSemibold)
    val row = s(TextSizes.textRow, LineHeights.textSm)
    val rowMedium = s(TextSizes.textRow, LineHeights.textSm, FontWeights.fontMedium)
    val rowSemibold = s(TextSizes.textRow, LineHeights.textSm, FontWeights.fontSemibold)
    val body = s(TextSizes.textSm, LineHeights.textSm)
    val bodyMedium = s(TextSizes.textSm, LineHeights.textSm, FontWeights.fontMedium)
    /** A place's numbers in Browse (the web's DueCount): Today's, and the missed ones (semibold), tabular. */
    val count = s(TextSizes.textSm, LineHeights.textSm).copy(fontFeatureSettings = "tnum")
    val countLate = s(TextSizes.textSm, LineHeights.textSm, FontWeights.fontSemibold).copy(fontFeatureSettings = "tnum")
    val meta = s(TextSizes.textMeta, LineHeights.textSm)
    val rowMeta = s(TextSizes.textRowMeta, LineHeights.textXs)
    val xs = s(TextSizes.textXs, LineHeights.textXs)
    val label = s(TextSizes.textXs, LineHeights.textXs, FontWeights.fontSemibold)
    val bar = s(TextSizes.textMicro, 12.1.sp, FontWeights.fontMedium)
    /** The calendar's weekday names (text-micro). */
    val micro = s(TextSizes.textMicro, 12.1.sp)
    /** The calendar's day numbers (text-micro, medium, tabular figures). */
    val microNumber = s(TextSizes.textMicro, 12.1.sp, FontWeights.fontMedium).copy(fontFeatureSettings = "tnum")
    /** The calendar month's chips and bars (text-tiny on a 15 px line). */
    val chip = s(TextSizes.textTiny, 15.sp)
    val chipMedium = s(TextSizes.textTiny, 15.sp, FontWeights.fontMedium)
    /** Today's date in the calendar's Today icon (the web's TodayIcon: 9.5 of the icon's 24 units, bold). */
    val todayIcon = s(9.5.sp, 11.sp, FontWeights.fontBold, -0.03f)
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

/**
 * The app's look, with this device's [appearance] (Settings › Appearance): the theme, the text
 * size (every sp scaled by it, as the web's root font size scales every rem), the task rows'
 * padding ([LocalRowDensity]) and whether things move ([LocalMotion]). [scaleText] false: the
 * context scales the text already ([TextScaleContext], the app's, which reaches its sheets and
 * menus too); previews and tests scale it here.
 */
@Composable
fun EnsydoTheme(appearance: Appearance = Appearance(), scaleText: Boolean = true, content: @Composable () -> Unit) {
    val dark = isDark(appearance.theme)
    val page = if (dark) appearance.darkBackground else appearance.lightBackground
    val colors = remember(dark, page) { EnsydoColors(dark, page) }
    val density = LocalDensity.current
    val scale = if (scaleText) appearance.textSize.scale else 1f
    val scaled = remember(density, scale) { scaledText(density, scale) }
    val motion = Motion(reduced = appearance.animations == AnimationsChoice.Off || !systemAnimates())
    CompositionLocalProvider(
        LocalColors provides colors,
        LocalDensity provides scaled,
        LocalRowDensity provides appearance.density,
        LocalNotesView provides appearance.notesView,
        LocalMotion provides motion,
    ) { EnsydoMaterial(dark, page) { ProvideRowWords(content) } }
}

fun lerpF(a: Float, b: Float, t: Float) = a + (b - a) * t
