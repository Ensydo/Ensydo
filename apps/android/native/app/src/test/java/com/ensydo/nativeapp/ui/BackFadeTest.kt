package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import androidx.activity.BackEventCompat
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** What's seen of a page the back gesture let go of (ksfwbE7V), read off the screen: the page on top is red, the one below blue. */
@Config(qualifiers = "w412dp-h915dp-mdpi")
class BackFadeTest : NotesComposeTest() {
    private class Case(val name: String, val dev: DevState, val inSheet: Boolean)

    private enum class P(val route: Route) { Under(Route.Today), Top(Route.List("garden")) }

    private val both = P.entries.toList()
    private var stack by mutableStateOf(both)
    private val ui = Chrome()
    private var case by mutableStateOf<Case?>(null)
    private lateinit var backs: OnBackPressedDispatcher
    private lateinit var root: View

    private fun pages(vararg five: Int) =
        Case("pages ${five.toList()}", SlideTuning.Pages.set(DevState().with(DevSwitches.BackPages, BackSlide.PICK), five.toList()), inSheet = false)

    private fun sheet(vararg five: Int) =
        Case("sheet ${five.toList()}", SlideTuning.SheetPages.set(DevState().with(DevSwitches.BackSheetPages, BackSlide.PICK), five.toList()), inSheet = true)

    private fun style(pick: String) = Case("pages $pick", DevState().with(DevSwitches.BackPages, pick).withValue(DevSwitches.BackPageFade, 60), inSheet = false)

    @Composable
    private fun Page(top: Boolean, m: Modifier) = Box(m.background(if (top) Color.Red else Color.Blue))

    private fun show(c: Case) {
        if (case == null) {
            rule.mainClock.autoAdvance = false
            rule.setContent {
                root = LocalView.current
                backs = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
                case?.let { c ->
                    key(c) {
                        EnsydoTheme {
                            CompositionLocalProvider(LocalMotion provides Motion(), LocalDev provides c.dev) {
                                if (c.inSheet) SheetPages(stack, { stack = stack.dropLast(1) }) { Page(it == P.Top, Modifier.fillMaxWidth().height(300.dp)) }
                                else PageStack(stack.map { it.route }, ui, onBack = { stack = stack.dropLast(1) }) { r, _, _ -> Page(r == P.Top.route, Modifier.fillMaxSize()) }
                            }
                        }
                    }
                }
            }
        }
        rule.runOnUiThread {
            stack = both
            case = c
            Snapshot.sendApplyNotifications()
        }
        frames(40)
    }

    private fun frames(n: Int = 1) = repeat(n) {
        rule.mainClock.advanceTimeByFrame()
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    private fun pull(progress: Float) {
        rule.runOnUiThread { backs.dispatchOnBackStarted(BackEventCompat(0f, 100f, 0f, BackEventCompat.EDGE_LEFT)) }
        frames()
        rule.runOnUiThread { backs.dispatchOnBackProgressed(BackEventCompat(0f, 100f, progress, BackEventCompat.EDGE_LEFT)) }
        frames(3)
    }

    /** How opaque the red page is where it's seen best (0 to 1), whatever is behind it: blue or grey adds as much red as green, or none. */
    private fun red(): Float = rule.runOnUiThread<Float> {
        val b = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        b.eraseColor(android.graphics.Color.WHITE)
        root.draw(Canvas(b))
        (0 until b.width).maxOf { x -> b.getPixel(x, 150).let { android.graphics.Color.red(it) - android.graphics.Color.green(it) } }.coerceAtLeast(0) / 255f
    }

    // @feature:views.phone-bar
    @Test
    fun letGoHalfWayThePageFadesAtOnceWhileItSlidesOn() {
        for (c in listOf(pages(40, 30, 100, 60, 0), pages(100, 30, 50, 60, 60), sheet(40, 25, 100, 60, 0), sheet(100, 25, 50, 60, 0))) {
            show(c)
            assertEquals(c.name, 1f, red(), 0.01f)
            pull(0.3f)
            val held = red()
            assertTrue("${c.name}: held at $held", held in 0.45f..0.8f)
            rule.runOnUiThread { backs.onBackPressed() }
            val seen = listOf(held) + (1..25).map { frames(); red() }
            seen.zipWithNext { a, b -> assertTrue("${c.name}: never brighter, no jump: $seen", a - b in -0.01f..0.2f) }
            // (The first frames only begin it.)
            assertTrue("${c.name}: gone after 160 ms: $seen", seen[10] <= 0.01f)
            assertEquals(c.name, both.take(1), stack)
        }
    }

    @Test
    fun aPageThatSlidesOffTheScreenFadesToo() {
        for (c in listOf(style("B"), style("F"))) {
            show(c)
            pull(0.3f)
            val held = red()
            assertTrue("${c.name}: held at $held", held in 0.6f..0.8f)
            rule.runOnUiThread { backs.onBackPressed() }
            val seen = listOf(held) + (1..25).map { frames(); red() }
            seen.zipWithNext { a, b -> assertTrue("${c.name}: never brighter, no jump: $seen", a - b in -0.01f..0.25f) }
            assertTrue("${c.name}: nearly gone after 130 ms: $seen", seen[8] <= 0.2f)
            assertEquals(c.name, both.take(1), stack)
        }
    }

    @Test
    fun takenBackItIsAsItWas() {
        for (c in listOf(pages(40, 30, 100, 60, 0), sheet(40, 25, 100, 60, 0))) {
            show(c)
            pull(0.3f)
            val held = red()
            rule.runOnUiThread { backs.dispatchOnBackCancelled() }
            val seen = listOf(held) + (1..30).map { frames(); red() }
            seen.zipWithNext { a, b -> assertTrue("${c.name}: only back: $seen", b >= a - 0.01f) }
            assertEquals(c.name, 1f, seen.last(), 0.01f)
            assertEquals(c.name, both, stack)
        }
    }
}
