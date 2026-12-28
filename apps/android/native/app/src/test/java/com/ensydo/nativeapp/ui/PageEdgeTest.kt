package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.core.graphics.get
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import kotlin.math.abs
import kotlin.math.roundToInt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** What's beside two pages that are both aside under the back gesture: their headers' ground, up to the screen's edges (7TLYPFDU). */
@Config(qualifiers = "w412dp-h915dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PageEdgeTest : NotesComposeTest() {
    private val nav = Nav(Route.Today)
    private lateinit var root: View
    private val activity get() = root.context as ComponentActivity
    private val header = Color(0xFF808080)
    private val tones = HeaderTones(header, Color.White, Color.White, Color.White)

    private fun step(ms: Long = 16) {
        rule.mainClock.advanceTimeBy(ms)
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        rule.mainClock.advanceTimeByFrame()
    }

    private fun show(style: String) {
        rule.mainClock.autoAdvance = false
        rule.setContent {
            root = LocalView.current
            EnsydoTheme {
                CompositionLocalProvider(LocalMotion provides Motion(), LocalDev provides DevState().with(DevSwitches.BackPages, style)) {
                    val stack by nav.stack.collectAsState()
                    Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                        PageStack(stack, Chrome(), onBack = { nav.back() }) { route, _, _ ->
                            GreyPage {
                                Box(Modifier.fillMaxWidth().height(100.dp).sunkGround(tones))
                                // (The page below: cut by its edges, as a board's columns are.)
                                if (route == Route.Today) for (side in listOf(Alignment.TopStart, Alignment.TopEnd)) Box(Modifier.align(side).padding(top = 300.dp).size(20.dp, 100.dp).background(Color.Blue))
                            }
                        }
                    }
                }
            }
        }
        step()
        rule.runOnUiThread { nav.go(Route.List("garden")) }
        step()
        step()
    }

    private fun shot(): Bitmap = rule.runOnUiThread<Bitmap> {
        Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888).also { root.draw(Canvas(it)) }
    }

    /** How far the grounds are from what they are [atRest], in steps of 255, at each of [at] (x to y): the header at 50, right under it at 105 (not at the edges, where its round corners are), beside what the page's edges cut at 350. */
    private fun off(atRest: Bitmap, at: List<Pair<Int, Int>>): Int {
        val now = shot()
        return at.maxOf { (x, y) -> abs((now[x, y] shr 8 and 0xFF) - (atRest[MIDDLE, y] shr 8 and 0xFF)) }
    }

    /** Held on the way (at its end a page that fades is gone), then let go until the page is gone. */
    private fun staysAtTheEdges(style: String, edges: List<Int>, solid: Boolean = false) {
        show(style)
        val rest = shot()
        assertEquals(0x80, rest[MIDDLE, 50] and 0xFF)
        assertTrue("grey under it", (rest[MIDDLE, 105] and 0xFF) in 0x90..0xFA)
        val middle = listOf(50, 105, 200, 350).map { MIDDLE to it }
        val leaving = edges.flatMap { listOf(it to 50, it to 200) } + if (solid) middle else emptyList()
        val held = leaving + edges.map { it to 350 }
        val event = { p: Float -> BackEventCompat(p * 300f, 400f, p, BackEventCompat.EDGE_LEFT) }
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackStarted(event(0f)) }
        step()
        var steps = 0
        for (p in listOf(0.1f, 0.4f, 0.25f)) {
            rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackProgressed(event(p)) }
            step()
            assertTrue("$style held at $p: ${off(rest, held)}", off(rest, held) <= 2)
        }
        rule.runOnUiThread { activity.onBackPressedDispatcher.onBackPressed() }
        while (nav.stack.value.size > 1 && steps < 60) {
            step()
            steps++
            assertTrue("$style let go, step $steps: ${off(rest, leaving)}", off(rest, leaving) <= 2)
        }
        assertTrue("it left in steps: $steps", steps in 3..59)
        step()
        assertEquals(0, off(rest, middle))
    }

    // @feature:views.phone-bar
    @Test
    fun thePreviousPagesHeaderReachesTheEdgeInSlide() = staysAtTheEdges(BackSlide.PICK, listOf(400, 411))

    // @feature:views.phone-bar
    @Test
    fun theHeadersStayAsTheyAreWhileSignalFades() = staysAtTheEdges(BackShift.PICK, listOf(411), solid = true)

    /** The page on top has a soft shadow at its left edge, on the previous one, and what's left of that is in its own colours. */
    // @feature:views.phone-bar
    @Test
    fun signalsPageOnTopHasASoftEdge() {
        show(BackShift.PICK)
        val rest = shot()
        val event = { p: Float -> BackEventCompat(p * 300f, 400f, p, BackEventCompat.EDGE_LEFT) }
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackStarted(event(0f)) }
        step()
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackProgressed(event(0.4f)) }
        step()
        val edge = (BackShift.top(0.4f).x * 412).roundToInt()
        val now = shot()
        val darker = { x: Int, y: Int -> (rest[MIDDLE, y] and 0xFF) - (now[x, y] and 0xFF) }
        for (y in listOf(50, 200)) {
            assertTrue("beside it at $y: ${darker(edge - 2, y)}", darker(edge - 2, y) in 3..28)
            assertTrue("softer further out", darker(edge - 14, y) in 0 until darker(edge - 2, y))
            assertTrue("none on it: ${darker(edge + 2, y)}", abs(darker(edge + 2, y)) <= 2)
        }
        // It ends where the page starts, wherever the finger is: no bright line between the two.
        for (p in listOf(0.2f, 0.25f, 0.3f, 0.35f, 0.45f)) {
            rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackProgressed(event(p)) }
            step()
            val at = (BackShift.top(p).x * 412).roundToInt()
            val held = shot()
            val shade = { x: Int -> (rest[MIDDLE, 200] and 0xFF) - (held[x, 200] and 0xFF) }
            assertTrue("at $p: ${shade(at - 1)} beside it, ${shade(at - 3)} further out", shade(at - 1) >= shade(at - 3) && shade(at - 1) > 0)
            // Softer step by step, without a seam, and nothing past its 28 dp.
            if (at < 34) continue
            val out = (1..34).map { shade(at - it) }
            assertTrue("at $p: $out", out.zipWithNext().all { (a, b) -> b <= a + 1 } && out.last() == 0)
        }
    }

    private companion object {
        const val MIDDLE = 206
    }
}
