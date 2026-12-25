package com.ensydo.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The finger's speed as a back gesture lets go, and the way that's left begun with it (jht9ItTN). */
class BackMomentumTest {
    @Test
    fun theSpeedIsOfTheLastMoves() {
        val s = GestureSpeed()
        assertEquals(0f, s.at(0), 0f)
        for (i in 0..40) s.add(i * 10L, i * 0.01f)
        assertEquals(0.001f, s.at(400), 0.0001f)
        assertEquals("it rested before it let go", 0f, s.at(500), 0f)
        for (i in 1..10) s.add(400 + i * 10L, 0.4f - i * 0.02f)
        assertEquals("going back", -0.002f, s.at(500), 0.0001f)
    }

    /** Both ways, at every speed: from its start at that speed (no slower than its mean), to its end, never past it. */
    @Test
    fun itStartsAtTheFingersSpeedAndNeverOvershoots() {
        for ((from, to) in listOf(0.5f to 1f, 0.5f to 0f, 0.1f to 1f, 0.9f to 1f)) for (v in listOf(-0.003f, 0f, 0.001f, 0.003f, 0.006f)) {
            val way = if (to > from) 1f else -1f
            val left = way * (to - from)
            val m = Momentum(from, to, way * v, 300f)
            val what = "$from to $to at $v: ${m.ms} ms"
            assertEquals(what, from, m.at(0f), 0f)
            assertEquals(what, to, m.at(1f), 0f)
            val starts = way * (m.at(0.001f) - from) / (0.001f * m.ms)
            assertEquals(what, maxOf(v, left / 300f).coerceAtMost(3f * left / m.ms), starts, 0.03f * starts)
            var last = from
            for (i in 1..200) {
                val at = m.at(i / 200f)
                assertTrue("$what: $last, $at", way * (at - last) >= -1e-6f && way * (to - at) >= 0f)
                last = at
            }
            assertTrue("$what: it eases into its end", way * (to - m.at(0.98f)) < left * 0.01f)
        }
    }

    @Test
    fun aFastFingerTakesLessTimeDownToACap() {
        val ms = listOf(0f, 0.006f, 0.01f, 1f).map { Momentum(0.5f, 1f, it, 300f).ms }
        assertEquals(ms.sortedDescending(), ms)
        assertEquals(listOf(300, 250, 150, 120), ms)
        assertEquals("nothing left", 0, Momentum(1f, 1f, 0.01f, 300f).ms)
    }
}
