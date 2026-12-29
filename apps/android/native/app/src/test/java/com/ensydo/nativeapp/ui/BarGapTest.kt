package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.click
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import kotlin.math.abs
import kotlin.math.sqrt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The gap between the current place's capsule and the pill's edge, as Settings › Developer sets it (GaPaRNXq). */
class BarGapTest : NotesComposeTest() {
    private var dev by mutableStateOf(DevState())
    private var current by mutableStateOf(0)
    private var shape = BarShape.Own
    private var capsule = Color.Unspecified
    private lateinit var view: View
    private val opened = mutableListOf<Int>()
    private val ui = Chrome()

    private fun state(gap: Int? = null, height: Int? = null, labels: Boolean = true) =
        DevState().with(DevSwitches.BarLabels, !labels).withValue(DevSwitches.BarHeight, height).withValue(DevSwitches.BarGap, gap)

    private fun show(state: DevState = DevState(), still: Boolean = true) {
        dev = state
        rule.setContent {
            CompositionLocalProvider(LocalDev provides dev) {
                EnsydoTheme {
                    shape = barShape()
                    capsule = LocalColors.current.capsule
                    view = LocalView.current
                    CompositionLocalProvider(LocalBarShape provides shape, LocalMotion provides Motion(reduced = still)) {
                        Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                            val scope = rememberCoroutineScope()
                            BarLayer(
                                ui = ui,
                                cards = remember { BarCardState(scope) },
                                current = current,
                                barAlpha = 1f,
                                barSink = 0f,
                                onPlace = { i, _ -> opened += i },
                                onSearchAgain = {},
                                onNewTask = {},
                                onHoldPick = {},
                                browse = {},
                                search = {},
                                places = BarTrial.PLACES,
                                fixed = true,
                            )
                        }
                    }
                }
            }
        }
    }

    private fun set(state: DevState, at: Int = current) {
        rule.runOnIdle {
            dev = state
            current = at
        }
        rule.waitForIdle()
    }

    private fun bounds(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot

    private fun Dp.px() = value * rule.density.density

    private fun picture() = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }

    /** Whether [pixel] has the capsule's colour. */
    private fun lit(pixel: Int): Boolean {
        val want = capsule.toArgb()
        return listOf(16, 8, 0).all { abs((pixel shr it and 0xff) - (want shr it and 0xff)) <= 1 }
    }

    /** The gaps on the screen, in px: above, below, beside the pill's end that [current] is at, and across that end's curve. */
    private fun drawn(): List<Float> = rule.runOnIdle {
        val bitmap = picture()
        fun lit(x: Float, y: Float): Boolean {
            if (x < 0 || y < 0 || x >= bitmap.width || y >= bitmap.height) return false
            return lit(bitmap.getPixel(x.toInt(), y.toInt()))
        }
        // From the pill's edge at [from] inwards ([step], one px long) until the capsule's colour goes on (the pill's own edge is a line of nearly that colour).
        fun gap(from: Offset, step: Offset): Float {
            val end = (shape.height / 2).px().toInt()
            return (0..end).first { i -> (i..i + 3).all { lit(from.x + step.x * (it + 0.5f), from.y + step.y * (it + 0.5f)) } }.toFloat()
        }
        val radius = (shape.height / 2).px()
        val first = current == 0
        val inward = if (first) 1f else -1f
        val left = Bar.edge(shape).px()
        val edge = if (first) left else view.width - left
        val bottom = view.height - 22.dp.px()
        val centre = Offset(edge + inward * radius, bottom - radius)
        val slant = sqrt(0.5f)
        listOf(
            gap(Offset(centre.x, bottom - 2 * radius), Offset(0f, 1f)),
            gap(Offset(centre.x, bottom), Offset(0f, -1f)),
            gap(Offset(edge, centre.y), Offset(inward, 0f)),
            gap(Offset(centre.x - inward * radius * slant, centre.y - radius * slant), Offset(inward * slant, slant)),
            gap(Offset(centre.x - inward * radius * slant, centre.y + radius * slant), Offset(inward * slant, -slant)),
        )
    }

    /** At both ends of the bar, on all sides and round the curve: what's drawn is the gap that's set. */
    private fun even() {
        show()
        for (labels in listOf(true, false)) for (height in listOf(48, null, 84)) for (gap in listOf(0, null, 16)) for (at in listOf(0, 4)) {
            set(state(gap, height, labels), at)
            val drawn = drawn()
            for (g in drawn) assertEquals("labels $labels, height $height, gap $gap → ${shape.gap}, place $at: $drawn", shape.gap.px(), g, 1.5f)
        }
    }

    // @feature:views.phone-bar
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun theGapIsTheSameOnAllSidesAndRoundTheCurve() = even()

    @Test
    @Config(qualifiers = "w360dp-h740dp-night-xxhdpi")
    fun alsoInTheDarkOnANarrowPhone() = even()

    /** The numbers: every pill, gap and width there can be. */
    @Test
    fun theFirstAndLastPlaceStandTheGapFromThePillsEnds() {
        for (five in listOf(true, false)) for (width in listOf(320, 360, 412, 800)) for (height in 48..84) for (gap in 0..16) {
            val shape = BarShape(five, height.dp, gap = gap.dp)
            val pill = width.dp - Bar.edge(shape) * 2
            val cells = Bar.cells(shape, pill, 5)
            val at = "$five $width $height $gap"
            assertEquals(at, gap.toFloat(), cells.left(0).value, 0.01f)
            assertEquals(at, gap.toFloat(), (pill - cells.left(4) - cells.width).value, 0.01f)
            assertEquals(at, height - 2f * gap, Bar.capsule(shape).value, 0.01f)
            // Round at its ends: as wide as high at least, so its curve has the pill's centre.
            assertTrue(at, cells.width.value + 0.01f >= Bar.capsule(shape).value)
            // What a finger has of a button: up to the next one, which lies over it.
            assertTrue("$at: ${cells.step}", minOf(cells.step, cells.button, Bar.button(shape)).value + 0.01f >= 48f)
        }
    }

    @Test
    fun usuallyItIsWhatItWas() {
        assertEquals(5.dp, BarShape.Five.gap)
        assertEquals(5.dp, BarShape.Own.gap)
        assertEquals(listOf(3.dp, 4.dp, 5.dp, 5.dp), listOf(48, 52, 56, 84).map { Bar.usualGap(it.dp) })
        // As before the gap could be set: 5 dp from the ends, neighbours overlapping by 8 dp.
        val cells = Bar.cells(BarShape.Five, 380.dp, 5)
        assertEquals((380.dp - 18.dp + 8.dp * 5) / 5, cells.width)
        assertEquals((cells.width - 8.dp).value, cells.step.value, 0.01f)
        show()
        assertEquals(BarShape.Five, shape)
    }

    /** A gap set wide gives way to a low bar and to its names, never below the usual one. */
    @Test
    fun theWidestGapLeavesRoomForTheIconAndItsName() {
        for (height in 48..84) {
            for (line in 10..60) {
                val widest = Bar.widestGap(height.dp, line.dp)
                assertTrue(widest in Bar.usualGap(height.dp)..Bar.WIDEST_GAP)
                if (widest > Bar.usualGap(height.dp)) assertTrue("$height $line", (height.dp - widest * 2).value >= (Bar.icon + Bar.nameGap).value + line)
            }
            assertTrue((height.dp - Bar.widestGap(height.dp, null) * 2) >= Bar.iconBox)
        }
        show(state(gap = 16, height = 84))
        assertEquals(16.dp, shape.gap)
        set(state(gap = 16))
        assertTrue("${shape.gap}", shape.gap > 5.dp && shape.gap < 16.dp)
    }

    @Test
    @Config(qualifiers = "de-w360dp-h740dp-xxhdpi", fontScale = 2f)
    fun largeTextKeepsTheUsualGapAtMost() {
        show(state(gap = 16))
        assertEquals(5.dp, shape.gap)
        set(state(gap = 1))
        assertEquals(1.dp, shape.gap)
        set(state(gap = 16, labels = false))
        assertTrue("no names, more room: ${shape.gap}", shape.gap > 5.dp)
    }

    /** Whatever the gap, a finger finds every place, and the + stays where it is. */
    @Test
    @Config(qualifiers = "w320dp-h640dp-xhdpi")
    fun everyPlaceIsStillATouchTarget() {
        show()
        val plus = bounds("new-task")
        for (height in listOf(null, 84)) for (gap in listOf(0, null, 16)) for (labels in listOf(true, false)) {
            set(state(gap, height, labels))
            if (height == null) assertEquals(plus, bounds("new-task"))
            val slots = (0..3).map { bounds("nav-slot-$it") } + bounds("nav-browse")
            for (s in slots) assertTrue("$gap: $s", s.height >= 48.dp.px() - 1f && s.width >= 48.dp.px() - 1f)
            for ((a, b) in slots.zipWithNext()) assertTrue("$gap: $a $b", b.left - a.left >= 48.dp.px() - 1f)
            opened.clear()
            for (i in 0..3) rule.onNodeWithTag("nav-slot-$i").performClick()
            assertEquals(listOf(0, 1, 2, 3), opened)
            // On its icon's edges too, not only in the middle: no neighbour lies over them.
            opened.clear()
            val edge = Bar.icon.px() / 2 - 1f
            for (i in 0..3) for (dx in listOf(-edge, edge)) rule.onNodeWithTag("nav-slot-$i").performTouchInput { click(center + Offset(dx, 0f)) }
            assertEquals("$height $gap", listOf(0, 0, 1, 1, 2, 2, 3, 3), opened)
        }
    }

    /** Browse slid left: the sections' names in the bar are whole and apart, in a bar without names and with the widest gap too. */
    // @feature:views.phone-bar
    @Test
    @Config(qualifiers = "w320dp-h640dp-xhdpi")
    fun aStripsNamesFitWhateverTheGap() {
        ui.barSections = BarSections((1..4).map { BarChoice("s$it", ChoiceKind.Section, "A long section name $it") }) {}
        show()
        for (height in listOf(null, 84)) for (gap in listOf(0, null, 16)) for (labels in listOf(true, false)) {
            val at = "height $height, gap $gap, labels $labels"
            set(state(gap, height, labels))
            rule.onNodeWithTag("nav-browse").performTouchInput {
                down(center)
                moveBy(Offset(-30f, 0f))
                moveBy(Offset(-30f, 0f))
            }
            rule.waitForIdle()
            val cells = (1..4).map { bounds("nav-strip-s$it") }
            val names = (1..4).map { rule.onNodeWithText("A long section name $it", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot }.sortedBy { it.left }
            for ((a, b) in names.zipWithNext()) assertTrue("$at: $a $b", b.left - a.right >= 2.dp.px() - 1.5f)
            for (n in names) {
                assertTrue("$at: $n is as high as elsewhere", n.height >= 12.dp.px())
                assertTrue("$at: $n in ${cells[0]}", n.bottom <= cells[0].bottom + 1f)
            }
            rule.onNodeWithTag("nav-browse").performTouchInput { cancel() }
            rule.waitForIdle()
        }
    }

    /** Sliding to another place, there and back: always inside the bar's ends, the gap kept, never narrower than round; another gap set on the way counts at once. */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun theGapStaysWhileTheBackgroundSlides() {
        show(state(gap = 10, labels = false), still = false)
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        val left = Bar.edge(shape).px()
        fun check(at: String): Float {
            val bitmap = picture()
            val top = bitmap.height - 22.dp.px() - shape.height.px()
            // Its ends, along the bar's middle; the icons there are inside it. Then the gap above it.
            val inside = (0 until bitmap.width).filter { lit(bitmap.getPixel(it, (top + (shape.height / 2).px()).toInt())) }
            val from = inside.first { x -> (x..x + 3).all { it in inside } }
            val to = inside.last { x -> (x - 3..x).all { it in inside } }
            val gap = shape.gap.px()
            assertTrue("$at: from $from", from >= left + gap - 2f)
            assertTrue("$at: to $to", to <= bitmap.width - left - gap + 2f)
            assertTrue("$at: $from to $to is round", to - from >= Bar.capsule(shape).px() - 3f)
            val middle = (from + to) / 2
            val above = (top.toInt() + 4..bitmap.height).first { lit(bitmap.getPixel(middle, it)) }
            assertEquals("$at: above", gap, above - top, 1.5f)
            return middle.toFloat()
        }
        for (to in listOf(4, 0)) {
            var last = check("at rest")
            var moved = 0
            rule.runOnUiThread { current = to }
            repeat(40) { frame ->
                rule.mainClock.advanceTimeByFrame()
                if (frame == 6) rule.runOnUiThread { dev = state(gap = if (to == 4) 4 else 10, labels = false) }
                val now = rule.runOnUiThread { check("to $to, frame $frame") }
                if (abs(now - last) > 1f) moved++
                last = now
            }
            assertTrue("it slid, in $moved frames", moved > 5)
        }
    }
}
