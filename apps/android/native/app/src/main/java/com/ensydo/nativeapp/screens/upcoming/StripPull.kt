package com.ensydo.nativeapp.screens.upcoming

import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.animate
import androidx.compose.foundation.MutatorMutex
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Motion

/** How far something is pulled open, as the week strip to its month: with the finger, then to the nearer end in [ms]. */
@Stable
internal class StripPull(open: Boolean = false, private val ms: Int = EnsydoTokens.duration.move, private val easing: Easing = Ease.Out) {
    /** 0 shut (the week), 1 open (the whole month). */
    var at by mutableFloatStateOf(if (open) 1f else 0f)
        private set

    /** The end it rests at or is on its way to. */
    var open by mutableStateOf(open)
        private set

    /** The pixels between the two. */
    var range = 1f

    private val moves = MutatorMutex()

    /** A finger takes it: whatever it was on its way to stops. */
    suspend fun take() = moves.mutate {}

    /** A finger's move [by] (down: > 0): what it took. Down is all its; up, what it isn't open for is the page's. */
    fun drag(by: Float): Float {
        val before = at
        at = (before + by / range).coerceIn(0f, 1f)
        return if (by > 0f || at > 0f) by else (at - before) * range
    }

    /** Closed by the finger already. */
    fun shut() {
        open = false
    }

    /** Let go at [velocity] (px/s; faster than [fling] goes its way), else to the nearer end. */
    suspend fun settle(velocity: Float, fling: Float, motion: Motion) = go(if (velocity > fling) true else if (velocity < -fling) false else at > 0.5f, motion)

    suspend fun go(open: Boolean, motion: Motion) = moves.mutate {
        this.open = open
        animate(at, if (open) 1f else 0f, animationSpec = motion.tween(ms, easing = easing)) { value, _ -> at = value }
    }

    companion object {
        val Kept: Saver<StripPull, Boolean> = Saver(save = { it.open }, restore = { StripPull(it) })
    }
}
