package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.board.bottomRoom
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The bar's height and labels, as Settings › Developer sets them (hSfZJSYr). */
class BarSizeTest : NotesComposeTest() {
    private val slots = listOf("nav-slot-0", "nav-slot-1", "nav-slot-2", "nav-slot-3", "nav-browse")
    private val opened = mutableListOf<String>()
    private var dev by mutableStateOf(DevState())
    private var shape = BarShape.Own

    private fun state(five: Boolean = true, height: Int? = null, labels: Boolean = true) =
        DevState().with(DevSwitches.BarTrial, five).with(DevSwitches.BarLabels, !labels).withValue(DevSwitches.BarHeight, height)

    private fun show(state: DevState) {
        dev = state
        rule.setContent {
            CompositionLocalProvider(LocalDev provides dev) {
                EnsydoTheme {
                    shape = barShape()
                    CompositionLocalProvider(LocalBarShape provides shape) {
                        Box(Modifier.fillMaxSize()) {
                            val scope = rememberCoroutineScope()
                            BarLayer(
                                ui = remember { Chrome() },
                                cards = remember { BarCardState(scope) },
                                current = 0,
                                barAlpha = 1f,
                                barSink = 0f,
                                onPlace = { _, choice -> opened += choice.value },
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

    private fun bounds(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot

    private fun names() = rule.onAllNodes(
        SemanticsMatcher.keyIsDefined(SemanticsActions.GetTextLayoutResult) and hasAnyAncestor(SemanticsMatcher("in the bar") { it.config.getOrNull(SemanticsProperties.TestTag) in slots }),
        useUnmergedTree = true,
    ).fetchSemanticsNodes()

    private fun Dp.px() = value * rule.density.density

    /** Every name is drawn whole, inside the capsule and under its icon. */
    private fun namesFit() {
        val capsuleBottom = pillBottom() - Bar.inset(shape).px()
        val names = names()
        assertEquals(5, names.size)
        for (n in names) {
            val out = mutableListOf<TextLayoutResult>()
            n.config[SemanticsActions.GetTextLayoutResult].action!!(out)
            val text = out.single()
            assertFalse("cut: ${text.layoutInput.text}", text.didOverflowHeight || text.isLineEllipsized(0))
            assertEquals("whole: ${text.layoutInput.text}", text.size.height.toFloat(), n.boundsInRoot.height, 1f)
            assertTrue("in the capsule: ${n.boundsInRoot.bottom} $capsuleBottom", n.boundsInRoot.bottom <= capsuleBottom + 1f)
        }
    }

    /** The + hangs a fixed distance above the pill, so its place says where the pill is. */
    private fun pillBottom() = bounds("new-task").bottom + (Bar.plusLift + shape.height).px()

    @Test
    fun withoutAnySettingItIsTheUsualBar() {
        show(DevState().with(DevSwitches.BarTrial, false))
        assertEquals(BarShape.Own, shape)
        rule.runOnIdle { dev = DevState() }
        rule.waitForIdle()
        assertEquals(BarShape.Five, shape)
        assertEquals("as high as before", 50.dp.px(), bounds("nav-slot-0").height, 1f)
        assertEquals(0.dp, shape.grown)
    }

    // @feature:views.phone-bar
    @Test
    fun aHeightAppliesAtOnceAndThePlusMovesAlong() {
        show(state())
        val plus = bounds("new-task")
        val middle = bounds("nav-slot-0").center.y
        rule.runOnIdle { dev = state(height = 80) }
        rule.waitForIdle()
        assertEquals("up by what the bar grew", 20.dp.px(), plus.top - bounds("new-task").top, 1f)
        assertEquals("as large as before", plus.height, bounds("new-task").height, 0f)
        assertEquals("the places stay in its middle", 10.dp.px(), middle - bounds("nav-slot-0").center.y, 1f)
        assertEquals(20.dp, shape.grown)
        namesFit()
    }

    @Test
    fun theLowestBarStillHasFullTouchTargetsAndWholeNames() {
        show(state(height = 48))
        assertEquals(48.dp, shape.height)
        for (s in slots) assertTrue("${bounds(s).height}", bounds(s).height >= 48.dp.px() - 1f)
        namesFit()
        for (i in 0..3) rule.onNodeWithTag("nav-slot-$i").performClick()
        assertEquals(listOf("inbox", "today", "upcoming", "habits"), opened)
    }

    @Test
    fun withoutLabelsTheIconsSitInTheMiddleAndKeepTheirNamesForTalkBack() {
        show(state(height = 48, labels = false))
        assertEquals(0, names().size)
        for (s in slots) {
            val node = rule.onNodeWithTag(s).fetchSemanticsNode()
            assertTrue(s, node.config[SemanticsProperties.ContentDescription].single().isNotEmpty())
            assertEquals("in the pill's middle", pillBottom() - 24.dp.px(), node.boundsInRoot.center.y, 1f)
        }
    }

    @Test
    @Config(qualifiers = "de-w360dp-h740dp-xxhdpi", fontScale = 2f)
    fun largeTextKeepsTheBarAsHighAsItsNamesNeed() {
        show(state(height = 48))
        assertTrue("${shape.height}", shape.height > 48.dp)
        namesFit()
        rule.runOnIdle { dev = state(height = 48, labels = false) }
        rule.waitForIdle()
        assertEquals("no names, no need", 48.dp, shape.height)
    }

    /** Wide enough that the names grow with the text size as far as the bar's height lets them. */
    @Test
    @Config(qualifiers = "de-w800dp-h1200dp-xhdpi", fontScale = 2f)
    fun largeTextOnATabletIsNotCutEither() {
        show(state(height = 48))
        namesFit()
        rule.runOnIdle { dev = state() }
        rule.waitForIdle()
        namesFit()
    }

    /** Scrolled to its end, a list's last row and a board's cards clear the + however tall the bar is. */
    @Test
    fun aTallerBarGetsMoreRoomUnderThePages() {
        lateinit var list: LazyListState
        var board = 0.dp
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalDev provides dev) {
                    CompositionLocalProvider(LocalBarShape provides barShape()) {
                        list = rememberLazyListState()
                        board = bottomRoom()
                        Page(PageHead("Work", LucidePaths.List, LocalColors.current.foreground), remember { Chrome() }, list) {
                            items(40) { Box(Modifier.fillMaxWidth().height(48.dp)) }
                        }
                    }
                }
            }
        }
        fun room() = rule.runOnIdle { list.layoutInfo.afterContentPadding to board }
        rule.runOnIdle { dev = state() }
        val (usual, usualBoard) = room()
        rule.runOnIdle { dev = state(height = 84) }
        assertEquals(24.dp.px(), (room().first - usual).toFloat(), 1f)
        assertEquals(usualBoard + 24.dp, room().second)
        rule.runOnIdle { dev = state(height = 48) }
        assertEquals("a lower bar takes none away: the selection bar is as tall as before", usual to usualBoard, room())
    }

    @Test
    fun everyHeightLeavesTheNamesRoom() {
        for (line in 10..60) for (five in listOf(true, false)) {
            val low = BarShape(five, Bar.lowest(five, line.dp))
            assertTrue(low.height >= Bar.LOWEST)
            if (low.height < BarShape.usual(five)) assertTrue("$line", Bar.capsule(low).value + 0.01f >= (Bar.icon + Bar.nameGap).value + line)
        }
    }

    @Test
    fun aStoredHeightOutsideTheRangeIsBroughtIntoIt() {
        assertEquals(84, DevState(on = setOf("bar-height=500")).value(DevSwitches.BarHeight))
        assertEquals(48, DevState(on = setOf("bar-height=1")).value(DevSwitches.BarHeight))
        assertNull(DevState(on = setOf("bar-height=x")).value(DevSwitches.BarHeight))
        assertNull(DevState().value(DevSwitches.BarHeight))
    }
}
