package com.ensydo.nativeapp.screens.list

import android.graphics.Canvas
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.onNodeWithTag
import androidx.core.graphics.createBitmap
import androidx.core.graphics.get
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** Folding a section in the plain list: what's below glides as one, and its rows wait for their room (1SXsBHPp). */
@Config(qualifiers = "w412dp-h915dp-mdpi")
class FoldMotionTest : NotesComposeTest() {
    private var folded by mutableStateOf(emptySet<String>())
    private lateinit var view: View

    private fun show(folded: Set<String>, model: ListModel = sampleList) {
        this.folded = folded
        rule.setContent {
            view = LocalView.current
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    ListContent(
                        ScreenState.Ready(model), this@FoldMotionTest.folded, Chrome(),
                        PageHead("Work", LucidePaths.List, LocalColors.current.foreground), "route-list", rememberLazyListState(),
                        {}, { _, _ -> }, {}, {}, {}, {}, {},
                    )
                }
            }
        }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
    }

    private fun frame() {
        rule.mainClock.advanceTimeByFrame()
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    private fun top(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().positionInRoot.y

    /** The tops of [tag] in each frame after the fold changes to [to]. */
    private fun path(tag: String, to: Set<String>): List<Float> {
        val path = mutableListOf(top(tag))
        rule.runOnUiThread { folded = to }
        repeat(40) {
            frame()
            path += top(tag)
        }
        return path
    }

    private fun glides(path: List<Float>) {
        val way = kotlin.math.abs(path.last() - path.first())
        assertTrue("it moved: $path", way > 100f)
        assertTrue("in steps: $path", path.zipWithNext { a, b -> kotlin.math.abs(b - a) }.max() < way / 2)
    }

    // @feature:sections.manage
    @Test
    fun theHeadingBelowGlidesUpWhenASectionFolds() {
        show(emptySet())
        glides(path("section-sec:s2", setOf("s1")))
    }

    // @feature:sections.manage
    @Test
    fun theHeadingBelowGlidesDownWhenASectionOpens() {
        show(setOf("s1"))
        glides(path("section-sec:s2", emptySet()))
    }

    // @feature:sections.manage
    @Test
    fun theRowsOfASectionJustOpenedWaitForTheirRoom() {
        // (The last section, so nothing else is drawn where its row is.)
        show(setOf("s2"), sampleList.copy(parts = sampleList.parts.dropLast(1)))
        rule.runOnUiThread { folded = emptySet() }
        await {
            frame()
            count("task-b1") == 1
        }
        rule.mainClock.advanceTimeBy(EnsydoTokens.duration.move / 4L)
        val early = drawn("task-b1")
        rule.mainClock.advanceTimeBy(EnsydoTokens.duration.move * 2L)
        assertEquals(false to true, early to drawn("task-b1"))
    }

    private fun drawn(tag: String): Boolean {
        val at = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot
        val shot = createBitmap(view.width, view.height)
        rule.runOnUiThread { view.draw(Canvas(shot)) }
        val ground = shot[at.right.toInt() - 1, at.center.y.toInt()]
        return (at.top.toInt() until at.bottom.toInt()).any { y -> (at.left.toInt() until at.right.toInt()).any { x -> shot[x, y] != ground } }
    }
}
