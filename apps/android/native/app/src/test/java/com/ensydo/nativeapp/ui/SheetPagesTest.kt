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
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.dates.SheetGrow
import com.ensydo.nativeapp.ui.dates.rememberSheetGrow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A sheet's pages: which one shows, back's way, and the back gesture that pulls the page along. */
@Config(qualifiers = "w412dp-h915dp-mdpi")
class SheetPagesTest : NotesComposeTest() {
    private enum class P { One, Two, Three }

    private var stack by mutableStateOf(listOf(P.One))
    private var first = 400
    private lateinit var backs: OnBackPressedDispatcher
    private val stays = mutableMapOf<P, () -> Boolean>()

    private fun show(reduced: Boolean = false, dev: DevState = DevState()) {
        rule.setContent {
            backs = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            androidx.compose.runtime.CompositionLocalProvider(LocalMotion provides Motion(reduced), LocalDev provides dev) {
                SheetPages(stack, { stack = stack.dropLast(1) }, Modifier.testTag("pages")) { p ->
                    stays[p] = LocalPageStays.current
                    Box(Modifier.fillMaxWidth().height(if (p == P.One) first.dp else 200.dp).testTag(p.name)) {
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
    fun aPageSlidingOffKnowsIt() {
        stack = listOf(P.One, P.Two)
        show()
        rule.waitForIdle()
        assertTrue("shown", stays.getValue(P.Two)())
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread { backs.onBackPressed() }
        rule.mainClock.advanceTimeBy(100)
        rule.onNodeWithTag("Two").assertExists()
        assertEquals("the one going, the one coming", false to true, stays.getValue(P.Two)() to stays.getValue(P.One)())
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

    /** A back gesture uncovers the first page, which fills the sheet: let go of, the page on top still pulls as far as it can grow. */
    @Test
    fun aGestureLetGoOfLeavesHowFarThePageOnTopCanGrow() {
        stack = listOf(P.One, P.Two)
        lateinit var grow: SheetGrow
        rule.setContent {
            backs = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            grow = rememberSheetGrow(full = false)
            SheetPages(stack, { stack = stack.dropLast(1) }) { p ->
                GrowingSheet(grow) { Box(Modifier.fillMaxWidth().height(if (p == P.One) 915.dp else 200.dp).testTag(p.name)) }
            }
        }
        rule.waitForIdle()
        assertEquals(715f, grow.way)
        pull()
        rule.onNodeWithTag("One").assertExists()
        assertEquals(715f, grow.way)
        rule.runOnUiThread { backs.dispatchOnBackCancelled() }
        rule.waitForIdle()
        assertEquals(715f, grow.way)
        rule.runOnUiThread { backs.onBackPressed() }
        rule.waitForIdle()
        assertEquals(0f, grow.way)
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

    // PlCJoX50: with a style being tried the finger takes the page all the way, away from the edge swiped.
    @Test
    fun aStyleTakesThePageAllTheWay() {
        stack = listOf(P.One, P.Two)
        show(dev = DevState().with(DevSwitches.BackSheetPages, "A"))
        rule.waitForIdle()
        pull(0.3f, BackEventCompat.EDGE_RIGHT)
        assertEquals("half the way, to the left", -206f, left(P.Two), 3f)
        rule.runOnUiThread { backs.dispatchOnBackCancelled() }
        rule.waitForIdle()
        assertEquals(0f, left(P.Two))
        pull(0.6f, BackEventCompat.EDGE_LEFT)
        rule.runOnUiThread { backs.onBackPressed() }
        rule.waitForIdle()
        assertEquals(listOf(P.One), stack)
        assertEquals(0f, left(P.One))
        rule.onNodeWithTag("Two").assertDoesNotExist()
    }

    private fun pull(progress: Float, edge: Int) {
        rule.runOnUiThread { backs.dispatchOnBackStarted(BackEventCompat(0f, 100f, 0f, edge)) }
        rule.waitForIdle()
        rule.runOnUiThread { backs.dispatchOnBackProgressed(BackEventCompat(0f, 100f, progress, edge)) }
        rule.waitForIdle()
    }

    @Test
    fun afterAGestureTakenBackTheArrowGoesTheUsualWay() {
        stack = listOf(P.One, P.Two)
        show(dev = DevState().with(DevSwitches.BackSheetPages, "A"))
        rule.waitForIdle()
        pull(0.3f, BackEventCompat.EDGE_RIGHT)
        rule.runOnUiThread { backs.dispatchOnBackCancelled() }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread {
            stack = listOf(P.One)
            Snapshot.sendApplyNotifications()
        }
        rule.mainClock.advanceTimeBy(48)
        assertTrue("to the right: ${left(P.Two)}", left(P.Two) > 0f)
        rule.mainClock.autoAdvance = true
    }

    private fun slide(vararg five: Int) = SlideTuning.SheetPages.set(DevState().with(DevSwitches.BackSheetPages, BackSlide.PICK), five.toList())

    private fun frames(n: Int) = repeat(n) {
        rule.mainClock.advanceTimeByFrame()
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    // q18ditIG: both pages to the right from either edge, and the sheet's height with them.
    // @feature:tasks.open-details
    @Test
    fun slideTakesBothPagesToTheRightFromEitherEdge() {
        for (tall in listOf(400, 200)) {
            first = tall
            stack = listOf(P.One, P.Two)
            if (tall == 400) show(dev = slide(100, 25, 0, 60, 0))
            rule.waitForIdle()
            for (edge in listOf(BackEventCompat.EDGE_LEFT, BackEventCompat.EDGE_RIGHT)) {
                pull(0.3f, edge)
                assertEquals(206f, left(P.Two), 2f)
                assertEquals("underneath, on its way to its place", -51.5f, left(P.One), 2f)
                assertEquals((200 + tall) / 2f, height().toFloat(), 2f)
                rule.runOnUiThread { backs.dispatchOnBackCancelled() }
                rule.waitForIdle()
                assertEquals(0f, left(P.Two))
                assertEquals(200, height())
                rule.onNodeWithTag("One").assertDoesNotExist()
            }
            pull(0.3f, BackEventCompat.EDGE_RIGHT)
            rule.mainClock.autoAdvance = false
            rule.runOnUiThread {
                backs.onBackPressed()
                Snapshot.sendApplyNotifications()
            }
            frames(6)
            assertTrue("on to the right: ${left(P.Two)}", left(P.Two) in 207f..412f)
            assertTrue("and the one below: ${left(P.One)}", left(P.One) in -51f..0f)
            rule.mainClock.autoAdvance = true
            rule.waitForIdle()
            assertEquals(listOf(P.One), stack)
            assertEquals(0f, left(P.One))
            assertEquals(tall, height())
            rule.onNodeWithTag("Two").assertDoesNotExist()
            stack = listOf(P.One, P.Two)
        }
    }

    @Test
    fun slidesBackWithoutAGestureIsTheSame() {
        stack = listOf(P.One, P.Two)
        show(dev = slide(40, 25, 0, 60, 0))
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread {
            stack = listOf(P.One)
            Snapshot.sendApplyNotifications()
        }
        val seen = (1..40).map {
            frames(1)
            runCatching { left(P.Two) to left(P.One) }.getOrNull()
        }.filterNotNull()
        assertTrue("it's seen on its way: $seen", seen.count { it.first in 1f..411f } > 5)
        seen.zipWithNext { a, b -> assertTrue("never back: $seen", b.first >= a.first - 0.5f && b.second >= a.second - 0.5f) }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(0f, left(P.One))
        rule.onNodeWithTag("Two").assertDoesNotExist()
    }

    /** A second back, or opening it again, while a page slides off: that one is gone, nothing is left half way. */
    @Test
    fun somethingElseWhileAPageSlidesOff() {
        for (then in listOf(listOf(P.One), listOf(P.One, P.Two, P.Three))) {
            stack = listOf(P.One, P.Two, P.Three)
            if (then.size == 1) show(dev = slide(100, 25, 0, 60, 0))
            rule.waitForIdle()
            rule.mainClock.autoAdvance = false
            rule.runOnUiThread {
                stack = listOf(P.One, P.Two)
                Snapshot.sendApplyNotifications()
            }
            frames(6)
            assertTrue("${left(P.Three)}", left(P.Three) in 1f..411f)
            rule.runOnUiThread {
                stack = then
                Snapshot.sendApplyNotifications()
            }
            frames(2)
            rule.mainClock.autoAdvance = true
            rule.waitForIdle()
            assertEquals(0f, left(then.last()))
            assertEquals(if (then.size == 1) 400 else 200, height())
            rule.onNodeWithTag("Two").assertDoesNotExist()
        }
    }

    @Test
    fun aGestureWhileAPageSlidesOffPullsTheNextOne() {
        stack = listOf(P.One, P.Two, P.Three)
        show(dev = slide(100, 25, 0, 60, 0))
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread {
            stack = listOf(P.One, P.Two)
            Snapshot.sendApplyNotifications()
        }
        frames(6)
        rule.runOnUiThread { backs.dispatchOnBackStarted(event(0f)) }
        frames(2)
        rule.runOnUiThread { backs.dispatchOnBackProgressed(event(0.3f)) }
        frames(3)
        assertEquals(206f, left(P.Two), 2f)
        assertEquals(-51.5f, left(P.One), 2f)
        rule.mainClock.autoAdvance = true
        rule.runOnUiThread { backs.onBackPressed() }
        rule.waitForIdle()
        assertEquals(listOf(P.One), stack)
        assertEquals(0f, left(P.One))
        assertEquals(400, height())
    }

    @Test
    fun slideIsStillWithReducedMotion() {
        stack = listOf(P.One, P.Two)
        show(reduced = true, dev = slide(100, 25, 0, 60, 0))
        rule.waitForIdle()
        pull(0.6f, BackEventCompat.EDGE_LEFT)
        assertEquals(0f, left(P.Two))
        rule.runOnUiThread { backs.onBackPressed() }
        rule.waitForIdle()
        assertEquals(0f, left(P.One))
        assertEquals(400, height())
    }

    private fun goes(to: List<P>) = rule.runOnUiThread {
        stack = to
        Snapshot.sendApplyNotifications()
    }

    /** Where [p] is in each of the next [n] frames it's there. */
    private fun seen(p: P, n: Int) = (1..n).mapNotNull {
        frames(1)
        runCatching { left(p) }.getOrNull()
    }

    @Test
    fun backWhileAPageStillSlidesInTurnsItRound() {
        show(dev = slide(100, 25, 0, 60, 0))
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        goes(listOf(P.One, P.Two))
        frames(6)
        val at = left(P.Two)
        assertTrue("$at", at in 1f..411f)
        goes(listOf(P.One))
        frames(2)
        val out = seen(P.Two, 30)
        assertTrue("it goes back out: from $at, $out", out.size > 3 && out.last() > at)
        out.zipWithNext { a, b -> assertTrue("$out", b >= a - 1f) }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(0f, left(P.One))
    }

    @Test
    fun aGestureThatCatchesAPageSlidingInHasTheOneBeforeInItsPlace() {
        show(dev = slide(100, 25, 0, 60, 0))
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        goes(listOf(P.One, P.Two))
        frames(6)
        rule.runOnUiThread { backs.dispatchOnBackStarted(event(0f)) }
        frames(3)
        rule.runOnUiThread { backs.dispatchOnBackProgressed(event(0.3f)) }
        frames(4)
        assertEquals(206f, left(P.Two), 2f)
        assertEquals(-51.5f, left(P.One), 2f)
        rule.mainClock.autoAdvance = true
        rule.runOnUiThread { backs.dispatchOnBackCancelled() }
        rule.waitForIdle()
        assertEquals(0f, left(P.Two))
    }

    @Test
    fun aPageOpenedAgainWhileItSlidesOffComesInAnew() {
        stack = listOf(P.One, P.Two)
        show(dev = slide(100, 25, 0, 60, 0))
        rule.onNodeWithTag("field-Two").performTextInput("b")
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        goes(listOf(P.One))
        frames(6)
        goes(listOf(P.One, P.Two))
        frames(5)
        val into = seen(P.Two, 25)
        assertTrue("it slides in: $into", into.first() in 100f..412f)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(0f, left(P.Two))
        rule.onNodeWithTag("field-Two").assertTextEquals("")
    }

    @Test
    fun aPageOnItsWayOutTakesNoTaps() {
        stack = listOf(P.One, P.Two)
        show(dev = slide(100, 25, 0, 60, 0))
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        goes(listOf(P.One))
        frames(5)
        rule.onNodeWithTag("field-Two").performTouchInput { click() }
        frames(1)
        rule.onNodeWithTag("field-Two").assertIsNotFocused()
        rule.mainClock.autoAdvance = true
    }
}
