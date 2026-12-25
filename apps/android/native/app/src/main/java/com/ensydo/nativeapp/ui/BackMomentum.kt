package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Immutable
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/*
 * What a back gesture hands on as the finger lets go (jht9ItTN): how fast it was ([GestureSpeed]), and the way
 * that's left, begun at that speed ([Momentum]). Plain numbers of any layer's: the task card's style F has them.
 */

/** How fast a gesture moves something, from its last [WINDOW] ms: positive on its way, negative going back. */
internal class GestureSpeed {
    private val times = LongArray(SIZE)
    private val places = FloatArray(SIZE)
    private var n = 0

    /** It was at [place] at [at] (uptime, ms). */
    fun add(at: Long, place: Float) {
        times[n % SIZE] = at
        places[n % SIZE] = place
        n++
    }

    /** Per ms at [now]; 0 for a finger that rests. */
    fun at(now: Long): Float {
        if (n < 2) return 0f
        val last = (n - 1) % SIZE
        if (now - times[last] > REST) return 0f
        var first = last
        for (i in n - 1 downTo max(0, n - SIZE)) {
            if (now - times[i % SIZE] > WINDOW) break
            first = i % SIZE
        }
        val ms = times[last] - times[first]
        return if (ms <= 0L) 0f else (places[last] - places[first]) / ms
    }

    private companion object {
        const val SIZE = 16
        const val WINDOW = 80L

        /** No move for this long: the finger rests. */
        const val REST = 60L
    }
}

/**
 * On [from] one place [to] another, starting at the finger's [speed] (per ms, signed) and easing into the end:
 * [own] ms at most, less for a fast finger. Never slower at first than its own mean speed, so a finger that
 * rested leaves no crawl; never back or past its end; [MIN_MS] caps the speed.
 */
@Immutable
internal class Momentum(private val from: Float, private val to: Float, speed: Float, own: Float) {
    private val left = abs(to - from)
    val ms: Int
    private val slope: Float

    init {
        val v = max(if (to >= from) speed else -speed, left / own)
        // (Three times the mean speed is the most this curve can start at without going past its end.)
        val time = if (left <= 0f) 0f else min(own, 3f * left / v).coerceAtLeast(MIN_MS)
        ms = time.roundToInt()
        slope = min(v * time, 3f * left)
    }

    /** Where it is after [t] (0 to 1) of [ms]. */
    fun at(t: Float): Float {
        if (t >= 1f || left <= 0f) return to
        val gone = (slope * t * (1f - t) * (1f - t) + left * t * t * (3f - 2f * t)).coerceIn(0f, left)
        return if (to >= from) from + gone else from - gone
    }

    private companion object {
        const val MIN_MS = 120f
    }
}
