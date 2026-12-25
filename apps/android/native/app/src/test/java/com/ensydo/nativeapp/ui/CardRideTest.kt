package com.ensydo.nativeapp.ui

import androidx.compose.runtime.BroadcastFrameClock
import androidx.compose.ui.geometry.Rect
import kotlin.math.abs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The task card let go of by the back gesture (jht9ItTN): it goes on from where the finger had it, as fast as that. */
class CardRideTest {
    private val clock = BroadcastFrameClock()
    private val scope = CoroutineScope(Dispatchers.Unconfined + clock + Job())
    private val geo = CardGeo(scope)
    private var now = 0L
    private val row = Rect(8f, 300f, 404f, 344f)

    @After
    fun end() = scope.cancel()

    private fun frames(n: Int) = repeat(n) {
        now += 16
        clock.sendFrame(now * 1_000_000)
    }

    private fun pull(k: Float) {
        now += 16
        geo.pull(k, 0f, row, now)
    }

    private fun far(a: CardPose, b: CardPose) =
        maxOf(maxOf(abs(a.ride - b.ride), abs(a.m - b.m), abs(a.ty - b.ty)), abs(a.body - b.body), abs(a.veil - b.veil), abs(a.alpha - b.alpha))

    private fun open(full: Boolean = false) {
        geo.pose = CardPose.rest(full)
        geo.phase = if (full) CardPhase.Full else CardPhase.Rest
    }

    /** Let go anywhere, at any speed, on every way, from the card and from full screen: on from exactly there, to the end, never back. */
    @Test
    fun nothingJumpsAsTheFingerLetsGo() {
        for (way in CardWay.entries) for (full in listOf(false, true)) for (i in 1..19) for (v in listOf(-0.01f, 0f, 0.0005f, 0.003f, 0.02f)) {
            val what = "$way full=$full at ${i / 20f} speed $v"
            val from = CardPose.rest(full)
            val rest = LetGo(from, way, i / 20f, v)
            var last = from.ridden(i / 20f)
            assertTrue(what, far(last, rest.at(0f)) < 1e-5f)
            for (ms in 1..rest.ms) {
                val p = rest.at(ms.toFloat() / rest.ms)
                assertTrue("$what went back at $ms", p.ride <= last.ride && p.body <= last.body && p.veil <= last.veil && p.alpha <= last.alpha)
                assertTrue("$what jumped by ${far(last, p)} at $ms of ${rest.ms}", far(last, p) < 0.05f)
                last = p
            }
            assertEquals(what, CardPose(0f, 0f, 0f, 0f, 0f, if (way == CardWay.Fade) 0f else 1f), last)
        }
    }

    /** Every part of the card moves on as fast as the finger moved it, on release and taken back. */
    @Test
    fun everyPartKeepsTheFingersSpeed() {
        val v = 0.002f
        for (moved in listOf(0.2f, 0.4f, 0.5f)) {
            for (rest in listOf(CardPose.rest(false), CardPose.rest(true))) {
                val here = rest.ridden(moved)
                val on = LetGo(rest, CardWay.Row, moved, v)
                assertTrue("on, at $moved", far(on.at(1f / on.ms), rest.ridden(moved + v)) < 0.0002f)
                val back = TakenBack(rest, rest, moved, 0f, -v)
                assertTrue("from there", far(here, back.at(0f)) < 1e-5f)
                assertTrue("back, at $moved", far(back.at(1f / back.ms), rest.ridden(moved - v)) < 0.0002f)
                assertEquals(rest, back.at(1f))
            }
        }
    }

    /** What the finger does to the card is what style F always did. */
    @Test
    fun theFingerHasItOnOneTimeline() {
        open()
        pull(0.5f)
        val p = geo.pose
        assertEquals(CardPose(0.5f, 0f, 0f, 2f / 3f, 0.5f, 1f).toString(), p.copy(body = 2f / 3f).toString())
        assertEquals(2f / 3f, p.body, 0.001f)
        val rest = geo.letGo(CardWay.Row, now)!!
        assertTrue(far(p, rest.at(0f)) < 1e-5f)
        assertNull("once", geo.letGo(CardWay.Row, now))
    }

    @Test
    fun aQuickSwipeEndsSoonerThanASlowRelease() {
        fun after(step: Float): Int {
            open()
            var k = 0f
            while (k < 0.45f) pull(k.also { k += step })
            return geo.letGo(CardWay.Row, now)!!.ms
        }
        val slow = after(0.01f)
        val quick = after(0.15f)
        assertTrue("$quick of $slow ms", quick < slow * 0.8f)
    }

    /** The card stands at the gesture's maximum while the finger goes on: it leaves with the finger's speed all the same. */
    @Test
    fun pastTheMaximumTheFingersOwnSpeedCounts() {
        fun ms(finger: (Int) -> Float): Int {
            open()
            for (i in 0..8) geo.pull(0.5f, 0f, row, i * 16L, finger = finger(i))
            return geo.letGo(CardWay.Row, 8 * 16L)!!.ms
        }
        assertTrue(ms { 0.5f + it * 0.15f } < ms { 0.5f })
    }

    @Test
    fun withASliderThatFadesItNothingJumpsEither() {
        open()
        geo.pull(0.5f, 0.4f, row, 0)
        val drawn = geo.pose
        assertEquals(0.6f, drawn.alpha, 0.001f)
        assertTrue(far(drawn, geo.letGo(CardWay.Row, 100)!!.at(0f)) < 1e-5f)
        val back = TakenBack(CardPose.rest(false), CardPose.rest(false), 0.5f, 0.4f, 0f)
        assertTrue(far(drawn, back.at(0f)) < 1e-5f)
        assertEquals(CardPose.rest(false), back.at(1f))
    }

    /** Taken back it returns the way it came, and caught again on its way it goes on from there. */
    @Test
    fun takenBackItReturnsTheWayItCame() {
        for (full in listOf(false, true)) {
            open(full)
            pull(0.3f)
            pull(0.6f)
            geo.takeBack(now)
            var last = geo.pose
            repeat(5) {
                frames(1)
                val p = geo.pose
                assertTrue("back: $last to $p", p.ride >= last.ride && p.body >= last.body && p.veil >= last.veil)
                assertTrue("the way it came: $p", far(p, CardPose.rest(full).ridden(1f - p.ride)) < 0.001f)
                last = p
            }
            pull(0f)
            assertTrue("caught where it was", far(last, geo.pose) < 1e-5f)
            pull(0.3f)
            geo.takeBack(now)
            frames(80)
            assertEquals(CardPose.rest(full), geo.pose)
            assertEquals(if (full) CardPhase.Full else CardPhase.Rest, geo.phase)
        }
    }

    /** Caught while it still opens, with no move of the finger: from there, and taken back it opens the rest of the way. */
    @Test
    fun aCardThatStillOpensIsCaughtWhereItIs() {
        geo.open(510, Ease.Sheet)
        frames(8)
        val half = geo.pose
        assertTrue("it was still opening", half.ride < 0.95f)
        pull(0f)
        assertEquals(half, geo.pose)
        geo.takeBack(now)
        frames(2)
        assertTrue("no jump: ${geo.pose}", far(half, geo.pose) < 0.3f)
        frames(80)
        assertEquals(CardPose.rest(false), geo.pose)
        assertEquals(CardPhase.Rest, geo.phase)
    }
}
