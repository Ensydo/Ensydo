package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.lerp
import kotlin.math.max
import kotlin.math.min

/**
 * The styles of predictive back to try (PlCJoX50): one choice for pages, one for sheets, one for the open card with
 * search and the header's cards, each with its sliders. Everything here is a pure function of where the gesture is, so
 * a style is a few numbers and a test can walk it. While the finger is down a layer is drawn at a *held* pose of `v` (0 to 1); let go, it goes from that
 * pose to its end (`gone` 0 to 1); taken back, `v` runs back to 0. So nothing jumps, whatever the style.
 */
@Immutable
data class BackPose(
    /** Sideways, in widths of the layer, away from the edge swiped. */
    val x: Float = 0f,
    /** Down, in heights of the layer. */
    val y: Float = 0f,
    val scale: Float = 1f,
    val alpha: Float = 1f,
    /** How round its corners are: 0 to 1, a card's. */
    val round: Float = 0f,
    /** Sideways on top of [x], the same on every screen. */
    val shift: Dp = 0.dp,
) {
    fun to(end: BackPose, t: Float) = if (t <= 0f) this else BackPose(lerpF(x, end.x, t), lerpF(y, end.y, t), lerpF(scale, end.scale, t), lerpF(alpha, end.alpha, t), lerpF(round, end.round, t), lerp(shift, end.shift, t))

    companion object {
        val Rest = BackPose()
    }
}

/** A style with its sliders as they're set. */
@Immutable
data class BackStyle(
    val pick: String,
    /** How far it goes at the gesture's maximum: a part of the width (or height), or what a shrinking one loses. */
    val far: Float,
    /** How much it has faded there. */
    val fade: Float,
    /** Where in the gesture the maximum is (0 to 1). */
    val reach: Float,
    /** The page below comes from the side the page on top leaves to, instead of the opposite one. */
    val sameSide: Boolean = false,
    /** Slide's own ([BackSlide]): how far aside the previous page starts, and how dark. */
    val under: Float = 0f,
    val dark: Float = 0f,
) {
    /** The gesture's own progress as this style's: even, so it keeps up with the finger, and full at [reach]. */
    fun held(progress: Float) = finger(progress).coerceAtMost(1f)

    /** The finger on that scale: past [reach] it goes on (over 1), which its speed counts. */
    fun finger(progress: Float) = progress.coerceIn(0f, 1f) / reach.coerceAtLeast(0.05f)
}

/** Pages: the one on top, the one below it, how dark that is, and what's behind the two. */
internal object BackPages {
    /** What a style's sliders are until they're set: how far, how much it fades (both in %). */
    fun own(pick: String): Pair<Int, Int> = when (pick) {
        "A" -> 50 to 100
        "B" -> 100 to 0
        "C" -> 25 to 0
        "D" -> 15 to 100
        "E" -> 0 to 100
        else -> 100 to 0
    }

    fun top(s: BackStyle, v: Float, gone: Float): BackPose = when {
        s.slides -> BackSlide.top(s, v, gone)
        s.shifts -> BackShift.top(v)
        else -> held(s, v).let { it.to(end(s, it), gone) }
    }

    private fun held(s: BackStyle, v: Float): BackPose {
        val alpha = 1f - s.fade * v
        return when (s.pick) {
            "C" -> BackPose(x = s.far * 0.4f * v, scale = shrunk(s.far * v), alpha = alpha, round = min(1f, v * 4f))
            "D" -> BackPose(scale = shrunk(s.far * v), alpha = alpha, round = min(1f, v * 4f))
            "F" -> BackPose(x = s.far * v, scale = 1f - CARD * bump(v), alpha = alpha, round = bump(v))
            else -> BackPose(x = s.far * v, alpha = alpha)
        }
    }

    /** Where it goes when let go: off the screen, or on a little until it can't be seen. */
    private fun end(s: BackStyle, from: BackPose): BackPose = when (s.pick) {
        "B", "F" -> from.copy(x = max(1f, from.x), scale = 1f, round = 0f, alpha = faded(s))
        "C" -> from.copy(x = from.x + 0.25f, alpha = 0f)
        "D" -> from.copy(scale = min(from.scale, shrunk(s.far)), alpha = 0f)
        else -> from.copy(x = max(from.x, s.far), alpha = 0f)
    }

    fun under(s: BackStyle, v: Float, gone: Float): BackPose {
        if (s.slides) return BackSlide.under(s, v)
        if (s.shifts) return BackShift.under(v)
        val side = if (s.sameSide) 1f else -1f
        val left = 1f - v
        return when (s.pick) {
            "A" -> BackPose(x = side * s.far * left)
            "B" -> BackPose(x = side * PARALLAX * left)
            "D" -> BackPose(scale = 1f + (1f - shrunk(s.far)) * 0.6f * left)
            "F" -> BackPose(x = side * (1f + GAP) * left, scale = 1f - CARD * bump(v), round = bump(v))
            else -> BackPose.Rest
        }.to(BackPose.Rest, gone)
    }

    /** How dark the page below still is (of the sheets' scrim). */
    fun dim(s: BackStyle, v: Float, gone: Float): Float = when (s.pick) {
        "B" -> 1f - v
        "C" -> min(1f, v * 4f)
        else -> 0f
    } * (1f - gone)

    /** The styles in which the page below comes in from a side. */
    val SIDED = listOf("A", "B", "F")

    /** How far aside the page below starts under a parallax slide, as iOS has it. */
    private const val PARALLAX = 0.3f
    private const val CARD = 0.12f

    /** Between two cards going by. */
    private const val GAP = 0.05f

    /** 0 at both ends, 1 between them. */
    private fun bump(v: Float) = min(1f, 5f * min(v, 1f - v))
}

/** A layer over the page: a sheet, the open card, search, a header's card. */
internal object BackLayers {
    fun own(pick: String): Pair<Int, Int> = when (pick) {
        "A" -> 40 to 0
        "B" -> 25 to 0
        "C" -> 0 to 100
        "D" -> 25 to 100
        "E" -> 35 to 100
        else -> 50 to 0
    }

    fun pose(s: BackStyle, v: Float, gone: Float): BackPose = held(s, v).let { it.to(end(s, it), gone) }

    /** [pose], for the layers without a row to ride to (search, a header's card): [RIDE] has them shrink and fade. */
    fun riding(s: BackStyle, v: Float, gone: Float): BackPose = pose(if (s.pick == RIDE) s.copy(fade = 1f) else s, v, gone)

    private fun held(s: BackStyle, v: Float): BackPose {
        val alpha = 1f - s.fade * v
        return when (s.pick) {
            "A", "C" -> BackPose(y = s.far * v, alpha = alpha)
            "E" -> BackPose(x = s.far * v, alpha = alpha)
            else -> BackPose(scale = shrunk(s.far * v), alpha = alpha)
        }
    }

    private fun end(s: BackStyle, from: BackPose): BackPose = when (s.pick) {
        "A" -> from.copy(y = max(1f, from.y), alpha = faded(s))
        "E" -> from.copy(x = max(from.x, s.far), alpha = 0f)
        "C" -> from.copy(alpha = 0f)
        else -> from.copy(scale = min(from.scale, shrunk(s.far)), alpha = 0f)
    }

    /** What's left of the veil over the page: it goes as the layer does. */
    fun veil(s: BackStyle, v: Float, gone: Float): Float {
        val p = held(s, v)
        return min(p.alpha, 1f - if (s.pick == "B" || s.pick == "F") 0.5f * v else max(p.x, p.y)).coerceIn(0f, 1f) * (1f - gone)
    }

    /** The card rides home from under the finger, instead of leaving the way it was going. */
    fun ridesHome(pick: String?) = pick == "B" || pick == RIDE

    /** The gesture pulls the card's own ride back towards its row. */
    const val RIDE = "F"
}

/** What one that goes off the screen ends at: transparent, unless its style keeps it solid (ksfwbE7V). */
private fun faded(s: BackStyle) = if (s.fade > 0f) 0f else 1f

/** What's left of a layer that lost [by] of its size: never so small that it's gone. */
private fun shrunk(by: Float) = (1f - by).coerceIn(0.3f, 1f)

/** Whether what's drawn at the maximum is gone already: then nothing is left to play, and letting go is quick. */
internal fun BackPose.away() = alpha <= 0.01f || x >= 1f || y >= 1f

/** A slider of the back gesture as it stands for the style picked: that one's own until it's set. */
internal fun backUsual(dev: DevState, s: DevSwitch): Int = when (s) {
    DevSwitches.BackPageFar -> dev.pick(DevSwitches.BackPages)?.let { BackPages.own(it).first }
    DevSwitches.BackPageFade -> dev.pick(DevSwitches.BackPages)?.let { BackPages.own(it).second }
    DevSwitches.BackSheetFar -> dev.pick(DevSwitches.BackSheets)?.let { BackLayers.own(it).first }
    DevSwitches.BackSheetFade -> dev.pick(DevSwitches.BackSheets)?.let { BackLayers.own(it).second }
    DevSwitches.BackCardFar -> dev.pick(DevSwitches.BackCard)?.let { BackLayers.own(it).first }
    DevSwitches.BackCardFade -> dev.pick(DevSwitches.BackCard)?.let { BackLayers.own(it).second }
    else -> null
} ?: s.usual

private fun style(dev: DevState, choice: DevSwitch, far: DevSwitch, fade: DevSwitch, reach: DevSwitch, sameSide: Boolean = false): BackStyle? {
    val pick = dev.pick(choice) ?: return null
    val of = { s: DevSwitch -> (dev.value(s) ?: backUsual(dev, s)) / 100f }
    return BackStyle(pick, of(far), of(fade), of(reach), sameSide)
}

/** The style picked for pages; null: none, as it is without. */
internal fun DevState.backPages(): BackStyle? = when (pick(DevSwitches.BackPages)) {
    BackSlide.PICK -> SlideTuning.Pages.style(this)
    BackShift.PICK -> BackShift.style
    else -> style(this, DevSwitches.BackPages, DevSwitches.BackPageFar, DevSwitches.BackPageFade, DevSwitches.BackPageReach, sameSide = pick(DevSwitches.BackPageSide) == "Same")
}

/** The one for sheets. */
internal fun DevState.backSheets(): BackStyle? = style(this, DevSwitches.BackSheets, DevSwitches.BackSheetFar, DevSwitches.BackSheetFade, DevSwitches.BackSheetReach)

/** The one for the open card, search and the header's cards. */
internal fun DevState.backCard(): BackStyle? = style(this, DevSwitches.BackCard, DevSwitches.BackCardFar, DevSwitches.BackCardFade, DevSwitches.BackCardReach)

/** How a sheet's page goes back to the one before it: its style, how much of the way the finger takes it, and by when. */
internal fun DevState.backSheetPages(): BackStyle? = pick(DevSwitches.BackSheetPages)?.let {
    if (it == BackSlide.PICK) SlideTuning.SheetPages.style(this)
    else BackStyle(it, (value(DevSwitches.BackSheetPagesFar) ?: DevSwitches.BackSheetPagesFar.usual) / 100f, 0f, (value(DevSwitches.BackSheetPagesReach) ?: DevSwitches.BackSheetPagesReach.usual) / 100f)
}

@Composable
internal fun cardBackStyle(): BackStyle? = LocalDev.current.backCard()
