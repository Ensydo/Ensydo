package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTouchHeightIsEqualTo
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The switch of a few ([Choice], [Segments]): its tile slides to the one chosen (XpzqG1dE). */
class SegmentsTest : NotesComposeTest() {
    private val glide = TabGlide()
    private var on by mutableIntStateOf(0)
    private val picked = mutableListOf<Int>()

    private fun show(reduced: Boolean = false) {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalMotion provides if (reduced) Motion(reduced = true) else LocalMotion.current) {
                    Box(Modifier.width(300.dp)) {
                        Segments(listOf("Do", "Avoid", "Chore").map { Segment(it, it) }, on, glide = glide) { picked += it; on = it }
                    }
                }
            }
        }
        rule.waitForIdle()
    }

    private fun told() = rule.runOnUiThread { Snapshot.sendApplyNotifications() }

    @Test
    fun theTileSlidesPastTheOnesBetween() {
        show()
        assertEquals(glide.parts[0], glide.at())
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("Chore").performClick()
        told()
        rule.mainClock.advanceTimeBy(100)
        val going = glide.at()!!
        assertTrue("on its way: $going", going.x > 0f && going.x < glide.parts[2].x)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(glide.parts[2], glide.at())
    }

    @Test
    fun withoutAnimationsItIsThereAtOnce() {
        show(reduced = true)
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("Avoid").performClick()
        told()
        repeat(3) { rule.mainClock.advanceTimeByFrame() }
        assertEquals(glide.parts[1], glide.at())
    }

    @Test
    fun forTalkBackTheyAreRadioButtonsAndTheChosenOneTakesNoTap() {
        show()
        rule.onNodeWithTag("Do").assertIsSelected().assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.RadioButton)).assertTouchHeightIsEqualTo(48.dp).performClick()
        rule.onNodeWithTag("Avoid").assertIsNotSelected().performClick()
        rule.onNodeWithTag("Avoid").assertIsSelected()
        assertEquals(listOf(1), picked)
    }

    /** The tile is drawn where the row puts the parts, whatever pixels are left over. */
    @Test
    fun thePartsShareTheWidthInWholePixels() {
        for (width in 300..306) {
            val parts = equalParts(width, 4)
            assertEquals(width.toFloat(), parts.last().x + parts.last().y, 0f)
            parts.zipWithNext { a, b -> assertEquals(Offset(a.x + a.y, b.y), b) }
        }
        assertEquals(emptyList<Offset>(), equalParts(300, 0))
    }
}
