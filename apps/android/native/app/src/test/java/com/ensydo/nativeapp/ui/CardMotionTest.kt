package com.ensydo.nativeapp.ui

import android.view.View
import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.core.graphics.createBitmap
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * The task card's motion at fixed clock times (8Etc6fBo): cut short it goes on from where it's
 * drawn, and under the back gesture it follows the finger, returns or closes.
 */
@Config(qualifiers = "w412dp-h915dp-mdpi")
class CardMotionTest : NotesComposeTest() {
    private val task = TaskRow("t1", "Write the report", done = false, listId = "inbox")
    private val row = Rect(8f, 300f, 404f, 344f)
    private val done = mutableListOf<String?>()
    private var inView = true
    private lateinit var activity: ComponentActivity
    private lateinit var root: View

    private fun show(origin: CardOrigin = CardOrigin.Row(row), motion: Motion = Motion(), task: TaskRow = this.task, rowLines: Int = 2, dev: DevState = trying("B"), full: Float = 0f) {
        rule.mainClock.autoAdvance = false
        rule.setContent {
            root = LocalView.current
            activity = root.context as ComponentActivity
            EnsydoTheme {
                CompositionLocalProvider(LocalMotion provides motion, LocalDev provides dev) {
                    if (done.isEmpty()) {
                        TaskCardOverlay(
                            req = CardRequest(if (origin is CardOrigin.Plus) null else task, origin, still = full > 0f, full = full),
                            listName = "Inbox",
                            inInbox = true,
                            rowRect = { if (origin is CardOrigin.Row && inView) row else null },
                            rowLines = { rowLines },
                            onSave = {},
                            onRename = { _, _ -> },
                            notesCore = FakeNotesCore(),
                            onDone = { done += it },
                            onCheckOff = {},
                            onUncheck = {},
                        )
                    }
                }
            }
        }
    }

    private fun step(ms: Long = 16) {
        rule.mainClock.advanceTimeBy(ms)
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    /** As drawn: with the back gesture's scale and shift. */
    private fun drawn(tag: String = "card-surface") = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot
    private fun height() = rule.onNodeWithTag("card-surface").fetchSemanticsNode().size.height

    private fun back() = rule.runOnUiThread { activity.onBackPressedDispatcher.onBackPressed() }
    private fun gesture(progress: Float, edge: Int = BackEventCompat.EDGE_LEFT) = rule.runOnUiThread {
        activity.onBackPressedDispatcher.dispatchOnBackProgressed(BackEventCompat(progress * 300f, 400f, progress, edge))
    }
    private fun startGesture(edge: Int = BackEventCompat.EDGE_LEFT) = rule.runOnUiThread {
        activity.onBackPressedDispatcher.dispatchOnBackStarted(BackEventCompat(0f, 400f, 0f, edge))
    }

    /** Every frame until the card is gone: its height never grows and reaches the row's. */
    private fun closesOntoItsRow() {
        var last = height()
        val first = last
        repeat(60) {
            step()
            if (done.isNotEmpty()) {
                assertEquals(listOf<String?>("t1"), done)
                assertTrue("it shrank from $first to its row's 44, last drawn at $last", last <= 47)
                return
            }
            val h = height()
            assertTrue("a closing card grew from $last to $h", h <= last)
            last = h
        }
        throw AssertionError("the card never closed")
    }

    // @feature:tasks.open-details
    @Test
    fun backWhileItOpensClosesItFromWhereItIs() {
        show()
        step(80)
        val half = height()
        back()
        closesOntoItsRow()
        assertTrue("it was still opening", half < 150)
    }

    // @feature:tasks.open-details
    @Test
    fun backWhileItSettlesFromAnEnlargeStillShrinksIntoItsRow() {
        show()
        step(900)
        rule.onNodeWithTag("card-band").performTouchInput {
            down(center)
            repeat(5) { moveBy(Offset(0f, -12.3f), 16) }
            moveBy(Offset(0f, 6.3f), 16)
            up()
        }
        step(300)
        back()
        closesOntoItsRow()
    }

    // @feature:tasks.open-details
    @Test
    fun aFingerTakesTheCardWhileItOpens() {
        show()
        step(200)
        rule.onNodeWithTag("card-band").performTouchInput {
            down(center)
            repeat(5) { moveBy(Offset(0f, 20.3f), 16) }
        }
        step()
        assertTrue("the card went down with the finger: ${drawn().top}", drawn().top > row.top + 40f)
    }

    // @feature:tasks.open-details
    @Test
    fun theCardGoesDownAsFarAsTheFinger() {
        show()
        step(900)
        val band = drawn("card-band").center
        rule.onRoot().performTouchInput { down(band) }
        // The first move is over the touch slop. Not whole pixels: Compose leaves out a move that
        // ends where it was within the node, which a finger on a moving card only does in a test.
        val tops = List(6) {
            rule.onRoot().performTouchInput { moveBy(Offset(0f, 20.3f), 16) }
            step()
            drawn().top
        }
        tops.zipWithNext { a, b -> assertEquals("$tops", 20.3f, b - a, 1.1f) }
    }

    // @feature:tasks.add
    @Test
    fun aNewTasksBandStaysOnTheBottomEdgeAsItGrowsOutOfThePlus() {
        show(CardOrigin.Plus(Offset(370f, 850f)))
        repeat(20) {
            step()
            val band = rule.onNodeWithTag("card-band").fetchSemanticsNode()
            val bottom = band.positionInRoot.y + band.size.height
            val surface = rule.onNodeWithTag("card-surface").fetchSemanticsNode()
            assertEquals("frame $it", surface.positionInRoot.y + surface.size.height, bottom, 1.5f)
        }
    }

    @Test
    fun withReducedMotionItIsThereAtOnce() {
        show(motion = Motion(reduced = true))
        step(48)
        val h = height()
        step(900)
        assertEquals(height(), h)
        assertTrue("open: $h", h > 100)
    }

    // @feature:tasks.open-details
    @Test
    fun theCardFollowsTheBackGestureAndReturnsWhenItIsTakenBack() {
        show()
        step(900)
        val rest = drawn()
        startGesture()
        var last = rest.width
        for (p in listOf(0.1f, 0.3f, 0.6f)) {
            gesture(p)
            step()
            assertTrue("smaller at $p", drawn().width < last)
            last = drawn().width
        }
        assertEquals(rest.width * 0.75f, last, 2f)
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackCancelled() }
        step(600)
        assertEquals(rest, drawn())
        assertEquals(emptyList<String?>(), done)
    }

    // @feature:tasks.open-details
    @Test
    fun lettingGoOfTheBackGestureClosesTheCardFromThere() {
        show()
        step(900)
        startGesture(BackEventCompat.EDGE_RIGHT)
        gesture(1f, BackEventCompat.EDGE_RIGHT)
        step()
        val held = drawn()
        back()
        step()
        assertEquals("no jump as it's let go", held.width, drawn().width, 6f)
        closesOntoItsRow()
    }

    // @feature:tasks.open-details
    @Test
    fun aCardThatGoesAsideGoesAwayFromTheEdgeSwiped() {
        show(dev = trying("E"))
        step(900)
        val rest = drawn().center.x
        startGesture(BackEventCompat.EDGE_RIGHT)
        gesture(1f, BackEventCompat.EDGE_RIGHT)
        step()
        assertTrue("away from the right edge", drawn().center.x < rest - 5f)
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackCancelled() }
        step(600)
        startGesture()
        gesture(1f)
        step()
        assertTrue("away from the left edge", drawn().center.x > rest + 5f)
    }

    @Test
    fun withReducedMotionTheBackGestureOnlyCloses() {
        show(motion = Motion(reduced = true))
        onlyCloses()
        step(100)
        assertEquals(listOf<String?>("t1"), done)
    }

    // @feature:tasks.open-details
    @Test
    fun withTheSwitchOffTheBackGestureOnlyCloses() {
        show(dev = DevState().withoutBackStyles())
        onlyCloses()
        step()
        closesOntoItsRow()
    }

    /** The gesture held moves nothing; let go, Back is on its way. */
    private fun onlyCloses() {
        step(900)
        val rest = drawn()
        startGesture()
        gesture(1f)
        step()
        assertEquals(rest, drawn())
        back()
    }

    // @feature:tasks.open-details
    @Test
    fun aLongTitleLeavesItsRowCutAsTheRowCutsIt() {
        assertEquals(1f, rowBreaks(0f), 0f)
        assertEquals(0f, rowBreaks(0.6f), 0f)
        // Whatever the row's height: its details and description are in it too.
        val high = Rect(8f, 300f, 404f, 392f)
        val long = task.copy(title = "Ask the landlord about the broken window in the kitchen, the heating that knocks at night and the key")
        show(CardOrigin.Row(high), task = long, rowLines = 1)
        step(32)
        assertEquals(22, rule.onNodeWithTag("card-title-row", useUnmergedTree = true).fetchSemanticsNode().size.height)
    }

    /** Swiped up and settled at full screen. */
    private fun showFull(dev: DevState = trying("B")) {
        show(dev = dev)
        step(900)
        rule.onNodeWithTag("card-band").performTouchInput {
            down(center)
            repeat(20) { moveBy(Offset(0f, -30.3f), 16) }
            up()
        }
        step(900)
        assertEquals(412f, drawn().width, 0f)
    }

    // Add and start another from a full screen: the next card fills it too, and pulled down it's as high as that one was.
    // @feature:tasks.add-again
    @Test
    fun theNextCardOfAFullScreenOneComesDownToACard() {
        show(CardOrigin.Plus(Offset(360f, 800f)), full = 180f)
        step(300)
        assertEquals("it fills the screen", 412f, drawn().width, 0f)
        rule.onNodeWithTag("card-band").performTouchInput { down(center) }
        var least = height()
        repeat(60) {
            rule.onNodeWithTag("card-band").performTouchInput { moveBy(Offset(0f, 12.3f), 16) }
            step()
            least = minOf(least, height())
        }
        rule.onNodeWithTag("card-band").performTouchInput { up() }
        repeat(60) {
            step()
            least = minOf(least, height())
        }
        assertTrue("it shrank to $least", least >= 100)
        assertTrue("it's a card again: ${drawn().width}", drawn().width < 412f)
    }

    // @feature:tasks.open-details
    @Test
    fun fromFullScreenTheBackGestureRoundsItAndLetsItSlideOffWhole() {
        showFull()
        startGesture()
        gesture(1f)
        step()
        val at = drawn()
        val image = createBitmap(412, 915)
        rule.runOnUiThread { root.draw(android.graphics.Canvas(image)) }
        val inside = image.getPixel(at.center.x.toInt(), at.top.toInt() + 3)
        assertNotEquals("its corner is cut", inside, image.getPixel(at.left.toInt() + 2, at.top.toInt() + 2))
        back()
        var top = 0f
        repeat(60) {
            step()
            if (done.isNotEmpty()) {
                assertTrue("off the screen before it's gone: $top", top >= 890f)
                return
            }
            top = rule.onNodeWithTag("card-surface").fetchSemanticsNode().positionInRoot.y
        }
        throw AssertionError("the card never closed")
    }

    // @feature:tasks.open-details
    @Test
    fun aFingerLiftedWhileItClosesDoesNotHoldIt() {
        show()
        step(900)
        rule.onNodeWithTag("card-band").performTouchInput {
            down(center)
            repeat(4) { moveBy(Offset(0f, -12.3f), 16) }
        }
        step()
        back()
        step(100)
        rule.onNodeWithTag("card-band").performTouchInput { up() }
        step()
        // Still closing: it would take Back again otherwise, and close (and add a new task) twice.
        rule.runOnUiThread { assertFalse(activity.onBackPressedDispatcher.hasEnabledCallbacks()) }
        closesOntoItsRow()
        step(900)
        assertEquals(listOf<String?>("t1"), done)
    }

    // @feature:tasks.open-details
    @Test
    fun aHeaderCardFollowsTheBackGesture() {
        var closed = 0
        rule.mainClock.autoAdvance = false
        rule.setContent {
            activity = LocalView.current.context as ComponentActivity
            EnsydoTheme { HeaderCard(open = true, onDismiss = { closed++ }) { Column(Modifier.testTag("inside")) { Txt("Rename", Type.row, LocalColors.current.foreground) } } }
        }
        step(400)
        val rest = drawn("inside")
        startGesture()
        gesture(1f)
        step()
        assertTrue(drawn("inside").width < rest.width * 0.95f)
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackCancelled() }
        step(600)
        assertEquals(rest, drawn("inside"))
        assertEquals(0, closed)
        back()
        assertEquals(1, closed)
    }

    // @feature:search.search
    @Test
    fun searchFollowsTheBackGesture() {
        var closed = 0
        rule.mainClock.autoAdvance = false
        rule.setContent {
            activity = LocalView.current.context as ComponentActivity
            EnsydoTheme {
                FloatSearchContent("", null, emptyList(), SearchPick({}, {}), onType = {}, onPick = { "" }, onUnpick = {}, onRemember = {}, onClose = { closed++ }, animate = false)
            }
        }
        step(400)
        val rest = drawn("search-input")
        startGesture()
        gesture(1f)
        step()
        assertTrue(drawn("search-input").width < rest.width * 0.95f)
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackCancelled() }
        step(600)
        assertEquals(rest, drawn("search-input"))
        assertEquals(0, closed)
        back()
        step(32)
        // A second Back while it closes stays with it: the page under it would take it.
        rule.runOnUiThread { assertTrue(activity.onBackPressedDispatcher.hasEnabledCallbacks()) }
        back()
        step(600)
        step()
        assertEquals(1, closed)
    }

    private fun trying(style: String) = DevState().with(DevSwitches.BackCard, style)

    /** F: the gesture itself rides the card towards its row; let go it gets there from under the finger. */
    // @feature:tasks.open-details
    @Test
    fun aStyleRidesTheCardTowardsItsRowUnderTheFinger() {
        show(dev = trying("F"))
        step(900)
        val rest = drawn()
        startGesture()
        gesture(0.3f)
        step()
        val some = drawn()
        assertTrue("shorter: ${some.height} of ${rest.height}", some.height < rest.height)
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackCancelled() }
        step(600)
        assertEquals(rest, drawn())
        startGesture()
        gesture(0.6f)
        step()
        val held = drawn()
        assertTrue(held.height < some.height)
        back()
        step()
        assertEquals("no jump as it's let go", held.height, drawn().height, 8f)
        closesOntoItsRow()
    }

    /** Let go after [progress] of the gesture: how high the card is, held and then at every frame until it's gone. */
    private fun letGoAt(progress: Float): List<Float> {
        startGesture()
        gesture(progress)
        step()
        val heights = mutableListOf(drawn().height)
        back()
        repeat(60) {
            step()
            if (done.isNotEmpty()) return heights
            heights += drawn().height
        }
        throw AssertionError("the card never closed")
    }

    /** No pause and no jump as it's let go: it moves on from the first frames, evenly enough. */
    // @feature:tasks.open-details
    @Test
    fun letGoTheCardGoesOnAtOnce() {
        show(dev = trying("F"))
        step(900)
        val rest = drawn().height
        val heights = letGoAt(0.3f)
        val steps = heights.zipWithNext { a, b -> a - b }
        assertTrue("moving within two frames: $heights", heights[0] - heights[2] > 1f)
        assertTrue("no jump: $heights", steps.all { it >= 0f && it < rest * 0.12f })
        assertEquals("onto its row", 44f, heights.last(), 4f)
        assertEquals(listOf<String?>("t1"), done)
    }

    // @feature:tasks.add
    @Test
    fun aNewTasksCardGoesBackIntoThePlusAsOneAnimation() {
        show(CardOrigin.Plus(Offset(370f, 850f)), dev = trying("F"))
        step(900)
        val rest = drawn().height
        val heights = letGoAt(0.3f)
        assertTrue("towards the + under the finger", heights[0] < rest)
        assertTrue("moving within two frames: $heights", heights[0] - heights[2] > 1f)
        assertTrue("$heights", heights.zipWithNext { a, b -> a - b }.all { it >= 0f && it < rest * 0.15f })
        assertTrue("into the +: ${heights.takeLast(3)}", heights.last() < 80f)
        assertEquals(listOf<String?>(null), done)
    }

    /** Its row is out of view: it goes on towards where that was and fades on the way. */
    // @feature:tasks.open-details
    @Test
    fun withItsRowOutOfViewTheCardFadesOnItsWay() {
        inView = false
        show(dev = trying("F"))
        step(900)
        val heights = letGoAt(0.3f)
        assertTrue("it moves on, never back: $heights", heights[0] - heights[2] > 1f && heights.zipWithNext { a, b -> a - b }.all { it >= 0f })
        assertEquals(listOf<String?>(null), done)
    }

    // @feature:tasks.open-details
    @Test
    fun aStyleRidesTheCardHomeFromFullScreenToo() {
        showFull(trying("F"))
        startGesture()
        gesture(0.3f)
        step()
        assertTrue("no longer full: ${drawn().width}", drawn().width < 412f)
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackCancelled() }
        step(600)
        assertEquals("full again", 412f, drawn().width, 0.5f)
        startGesture()
        gesture(0.6f)
        step()
        back()
        closesOntoItsRow()
    }

    // @feature:tasks.open-details
    @Test
    fun aStyleTakesTheCardAwayTheWayItWasGoing() {
        show(dev = trying("A"))
        step(900)
        val rest = drawn()
        startGesture()
        gesture(0.3f)
        step()
        val held = drawn()
        assertTrue("down", held.top > rest.top)
        back()
        step(32)
        assertTrue("and on down", done.isNotEmpty() || drawn().top > held.top)
        step(400)
        step()
        assertEquals(listOf<String?>(null), done)
    }

    // @feature:tasks.open-details
    @Test
    fun withReducedMotionNoStyleMovesTheCard() {
        show(motion = Motion(reduced = true), dev = trying("F"))
        onlyCloses()
        step(100)
        assertEquals(listOf<String?>("t1"), done)
    }

    // @feature:tasks.open-details
    @Test
    fun aDragAsTheCardReturnsFromAStylesGestureLeavesItWhole() {
        show(dev = trying("F"))
        step(900)
        val rest = drawn()
        startGesture()
        gesture(0.6f)
        step()
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackCancelled() }
        step(48)
        assertTrue("still on its way", drawn().height < rest.height)
        rule.onNodeWithTag("card-band").performTouchInput {
            down(center)
            repeat(4) { moveBy(Offset(0f, 12f), 16) }
        }
        step(600)
        assertEquals("its ride went on under the finger", rest.height, drawn().height, 0.5f)
        rule.onNodeWithTag("card-band").performTouchInput { up() }
        step(900)
        assertEquals(rest, drawn())
    }

    // @feature:tasks.open-details
    @Test
    fun aStylesGestureTakenBackWhileThePulledCardSettlesPutsItBackInPlace() {
        show(dev = trying("F"))
        step(900)
        val rest = drawn()
        rule.onNodeWithTag("card-band").performTouchInput {
            down(center)
            repeat(6) { moveBy(Offset(0f, 14f), 16) }
            advanceEventTime(200)
            up()
        }
        step(32)
        assertTrue("still pulled down: ${drawn().top}", drawn().top > rest.top + 5f)
        startGesture()
        gesture(0.2f)
        step()
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackCancelled() }
        step(900)
        assertEquals(rest, drawn())
    }

    // @feature:tasks.open-details
    @Test
    fun letGoAtTheMaximumACardWithAWayLeftStillGoesIt() {
        show(dev = trying("A"))
        step(900)
        startGesture()
        gesture(1f)
        step()
        val held = drawn()
        back()
        step(80)
        assertTrue("not gone at once", done.isEmpty())
        assertTrue(drawn().top > held.top)
        step(200)
        step()
        assertEquals(listOf<String?>(null), done)
    }
}
