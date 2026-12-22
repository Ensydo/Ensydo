package com.ensydo.nativeapp.ui

import androidx.activity.BackEventCompat
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A sheet's pages: which one shows, back's way, and the back gesture that pulls the page along. */
@Config(qualifiers = "w412dp-h915dp-mdpi")
class SheetPagesTest : NotesComposeTest() {
    private enum class P { One, Two, Three }

    private var stack by mutableStateOf(listOf(P.One))
    private lateinit var backs: OnBackPressedDispatcher

    private fun show(reduced: Boolean = false) {
        rule.setContent {
            backs = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            androidx.compose.runtime.CompositionLocalProvider(LocalMotion provides Motion(reduced)) {
                SheetPages(stack, { stack = stack.dropLast(1) }, Modifier.testTag("pages")) { p ->
                    Box(Modifier.fillMaxWidth().height(if (p == P.One) 400.dp else 200.dp).testTag(p.name)) {
                        if (p != P.Three) {
                            var text by rememberSaveable { mutableStateOf("") }
                            BasicTextField(text, { text = it }, Modifier.testTag("field-${p.name}"))
                        }
                    }
                }
            }
        }
    }

    private fun left(p: P) = rule.onNodeWithTag(p.name).fetchSemanticsNode().positionInRoot.x
    private fun height() = rule.onNodeWithTag("pages").fetchSemanticsNode().size.height
    private fun event(progress: Float) = BackEventCompat(0f, 100f, progress, BackEventCompat.EDGE_LEFT)

    @Test
    fun aDeeperPageSlidesInAndTheHeightGoesWithIt() {
        show()
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread {
            stack = listOf(P.One, P.Two)
            Snapshot.sendApplyNotifications()
        }
        rule.mainClock.advanceTimeBy(100)
        assertTrue("on its way in: ${left(P.Two)}", left(P.Two) in 1f..411f)
        assertTrue("the one under it moves aside: ${left(P.One)}", left(P.One) < 0f)
        assertTrue("between the two heights: ${height()}", height() in 201..399)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(0f, left(P.Two))
        assertEquals(200, height())
        rule.onNodeWithTag("One").assertDoesNotExist()
    }

    @Test
    fun backGoesOnePageUpAndEndsAtTheFirst() {
        stack = listOf(P.One, P.Two, P.Three)
        show()
        rule.waitForIdle()
        rule.runOnUiThread { backs.onBackPressed() }
        rule.waitForIdle()
        assertEquals(listOf(P.One, P.Two), stack)
        rule.runOnUiThread { backs.onBackPressed() }
        rule.waitForIdle()
        assertEquals(listOf(P.One), stack)
        // The first page's back is the sheet's.
        assertEquals(false, backs.hasEnabledCallbacks())
    }

    @Test
    fun theBackGesturePullsThePageAndLettingGoOfItPutsItBack() {
        stack = listOf(P.One, P.Two)
        show()
        rule.waitForIdle()
        pull()
        assertTrue("pulled aside: ${left(P.Two)}", left(P.Two) > 50f)
        rule.runOnUiThread { backs.dispatchOnBackCancelled() }
        rule.waitForIdle()
        assertEquals(listOf(P.One, P.Two), stack)
        assertEquals(0f, left(P.Two))
        rule.onNodeWithTag("One").assertDoesNotExist()
        // And once more, to its end.
        pull()
        rule.runOnUiThread { backs.onBackPressed() }
        rule.waitForIdle()
        assertEquals(listOf(P.One), stack)
        assertEquals(0f, left(P.One))
        rule.onNodeWithTag("Two").assertDoesNotExist()
        assertEquals(400, height())
    }

    @Test
    fun twoBacksAtOnceGoNoFurtherThanTheFirstPage() {
        stack = listOf(P.One, P.Two)
        show()
        rule.waitForIdle()
        rule.runOnUiThread {
            backs.onBackPressed()
            backs.onBackPressed()
        }
        rule.waitForIdle()
        assertEquals(listOf(P.One), stack)
    }

    @Test
    fun aPageThatIsGoneAnywayDoesntComeBackWithACancelledGesture() {
        stack = listOf(P.One, P.Two)
        show()
        rule.waitForIdle()
        pull()
        stack = listOf(P.One)
        rule.waitForIdle()
        rule.runOnUiThread { backs.dispatchOnBackCancelled() }
        rule.waitForIdle()
        rule.onNodeWithTag("Two").assertDoesNotExist()
        assertEquals(0f, left(P.One))
    }

    private fun pull() {
        rule.runOnUiThread { backs.dispatchOnBackStarted(event(0f)) }
        rule.waitForIdle()
        for (i in 1..5) {
            rule.runOnUiThread { backs.dispatchOnBackProgressed(event(i / 5f)) }
            rule.waitForIdle()
        }
    }

    @Test
    fun aPageUnderAnotherKeepsItsFieldAndOneThatIsGoneStartsAnew() {
        show()
        rule.onNodeWithTag("field-One").performTextInput("a")
        stack = listOf(P.One, P.Two)
        rule.waitForIdle()
        rule.onNodeWithTag("field-Two").performTextInput("b")
        stack = listOf(P.One)
        rule.waitForIdle()
        rule.onNodeWithTag("field-One").assertTextEquals("a")
        stack = listOf(P.One, P.Two)
        rule.waitForIdle()
        rule.onNodeWithTag("field-Two").assertTextEquals("")
    }

    @Test
    fun reducedMotionChangesThePagesAtOnce() {
        show(reduced = true)
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread {
            stack = listOf(P.One, P.Two)
            Snapshot.sendApplyNotifications()
        }
        rule.mainClock.advanceTimeBy(48)
        assertEquals(0f, left(P.Two))
        assertEquals(200, height())
    }
}
