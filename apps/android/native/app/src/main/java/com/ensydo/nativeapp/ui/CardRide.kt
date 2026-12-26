package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Immutable

/** Where a card the back gesture let go of ends: in its row, in the +, or nowhere (its row is out of view), where it fades on its way. */
internal enum class CardWay(val ms: Int) {
    Row(EnsydoTokens.duration.ride),
    Plus(EnsydoTokens.duration.cardPlus),
    Fade(EnsydoTokens.duration.cardFade),
}

/** The open card's moving parts ([CardGeo]) at one moment. [turned]: how far one that came out of its place in the list goes to the + instead, and whether the way home [turns] it there. */
@Immutable
internal data class CardPose(val ride: Float, val m: Float, val ty: Float, val body: Float, val veil: Float, val alpha: Float, val turned: Float = 0f, val turns: Boolean = false) {
    fun to(o: CardPose, t: Float) =
        CardPose(lerpF(ride, o.ride, t), lerpF(m, o.m, t), lerpF(ty, o.ty, t), lerpF(body, o.body, t), lerpF(veil, o.veil, t), lerpF(alpha, o.alpha, t), lerpF(turned, o.turned, t), turns)

    /** The card taken hold of here once the back gesture, or what follows it, has [moved] it that far (0 to 1) home: all of it on this one timeline. */
    fun ridden(moved: Float): CardPose {
        val left = 1f - moved
        return CardPose(ride * left, m * left, ty * left, body * (1f - ((moved - 0.3f) / 0.6f).coerceIn(0f, 1f)), veil * left, alpha, if (turns) lerpF(turned, 1f, moved) else turned, turns)
    }

    companion object {
        fun rest(full: Boolean) = CardPose(ride = 1f, m = if (full) 1f else 0f, ty = 0f, body = 1f, veil = 1f, alpha = 1f)
    }
}

/** The rest of the card's ride home once the finger lets go, on from where that has [moved] it, at its [speed]. */
@Immutable
internal class LetGo(private val from: CardPose, val way: CardWay, private val moved: Float, speed: Float) {
    private val on = Momentum(moved, 1f, speed, way.ms * (0.4f + 0.6f * (1f - moved)))
    val ms: Int get() = on.ms

    fun at(t: Float): CardPose {
        val now = on.at(t)
        val p = from.ridden(now)
        return if (way == CardWay.Fade) p.copy(alpha = if (now >= 1f) 0f else p.alpha * (1f - now) / (1f - moved)) else p
    }
}

/** The card's ride back to [rest] once the gesture is taken back: the way it came, at the finger's [speed]. */
@Immutable
internal class TakenBack(private val from: CardPose, private val rest: CardPose, private val moved: Float, private val faded: Float, speed: Float) {
    private val back = Momentum(moved, 0f, speed, EnsydoTokens.duration.move.toFloat())
    val ms: Int = if (back.ms == 0) EnsydoTokens.duration.move else back.ms

    fun at(t: Float): CardPose {
        val now = back.at(t)
        // (One caught while it still moved doesn't return to there, but to its rest.)
        val p = from.to(rest, t * t * (3f - 2f * t)).ridden(now)
        return p.copy(alpha = p.alpha * (1f - if (moved > 0f) faded * now / moved else 0f))
    }
}
