package com.ensydo.wear

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.abs

/**
 * A task's box sits on the middle of its title's first line (fc4GRmG7: the user saw it sit below
 * the text), in the rows, in a task's details and for its checklist items, at the watch's normal
 * and large text sizes. Relations only: box middle against text middle, no picked numbers.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w227dp-h227dp-round")
class WearLayoutTest {
    @get:Rule val compose = createComposeRule()

    private val oneLine = PhoneView.Task("t", "Call Sam", "", false, 0, "", "")
    private val withChecklist = oneLine.copy(
        checklist = listOf(PhoneView.Line("Ask Sam and Alex which evening suits them best of all", false)),
        checklistDone = 0,
        checklistTotal = 1,
    )

    private fun show(fontScale: Float, content: @Composable () -> Unit) = compose.setContent {
        val d = LocalDensity.current
        CompositionLocalProvider(LocalDensity provides Density(d.density, fontScale)) { Theme(content) }
    }

    private fun SemanticsNodeInteraction.middle(): Dp = getUnclippedBoundsInRoot().let { (it.top + it.bottom) / 2 }

    private fun assertNear(what: String, expected: Dp, actual: Dp) =
        assertTrue("$what: box middle $actual, text middle $expected", abs((expected - actual).value) <= 0.5f)

    private fun rowBoxOnTitle(fontScale: Float) {
        show(fontScale) { TaskRow(oneLine) {} }
        assertNear("row at $fontScale×", compose.onNodeWithTag("task-title", useUnmergedTree = true).middle(), compose.onNodeWithTag("tickbox", useUnmergedTree = true).middle())
    }

    private fun detailsBoxOnTitle(fontScale: Float) {
        show(fontScale) { Details(oneLine) }
        assertNear("details at $fontScale×", compose.onNodeWithTag("task-title", useUnmergedTree = true).middle(), compose.onNodeWithTag("tickbox", useUnmergedTree = true).middle())
    }

    @Test fun rowBoxOnTitle() = rowBoxOnTitle(1f)

    @Test fun rowBoxOnLargeTitle() = rowBoxOnTitle(1.5f)

    @Test fun detailsBoxOnTitle() = detailsBoxOnTitle(1f)

    @Test fun detailsBoxOnLargeTitle() = detailsBoxOnTitle(1.5f)

    /** A wrapped item keeps its box beside the first line, not between the two */
    @Test
    fun checklistBoxOnFirstLine() {
        show(1f) { Details(withChecklist) }
        val text = compose.onNodeWithTag("item-text", useUnmergedTree = true).getUnclippedBoundsInRoot()
        val box = compose.onNodeWithTag("item-box", useUnmergedTree = true).getUnclippedBoundsInRoot()
        val lineHeight = text.height / 2
        assertTrue("the item wraps to two lines (${text.height} tall)", text.height > box.height * 1.5f)
        assertNear("checklist item", text.top + lineHeight / 2, (box.top + box.bottom) / 2)
    }
}
