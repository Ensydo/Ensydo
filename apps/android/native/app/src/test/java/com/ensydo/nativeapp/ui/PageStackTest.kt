package com.ensydo.nativeapp.ui

import android.view.View
import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.click
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeRight
import com.ensydo.nativeapp.TaskRow as Task
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.RowSwipe
import com.ensydo.nativeapp.screens.settings.SettingsModel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The page stack and the bar's card under the back gesture (8Etc6fBo), at fixed clock times. */
@Config(qualifiers = "w412dp-h915dp-mdpi")
class PageStackTest : NotesComposeTest() {
    private val nav = Nav(Route.Today)
    private val ui = Chrome()
    private val garden = Route.List("garden")
    private lateinit var root: View
    private val activity get() = root.context as ComponentActivity

    /** Each page's list, whether it's drawn as the one below, and how often each was made. */
    private val lists = mutableMapOf<Route, LazyListState>()
    private val below = mutableMapOf<Route, Boolean>()
    private val made = mutableListOf<Route>()
    private val checked = mutableListOf<String>()
    private val opened = mutableListOf<String>()
    private val nonces = mutableSetOf<Triple<Route, Long, Pair<String, Long>?>>()

    private fun show(motion: Motion = Motion(), follows: Boolean = true, dev: DevState = DevState().withoutBackStyles().with(DevSwitches.PredictiveBack, follows)) {
        rule.mainClock.autoAdvance = false
        rule.setContent {
            root = LocalView.current
            EnsydoTheme {
                CompositionLocalProvider(LocalMotion provides motion, LocalDev provides dev, LocalSynced provides SettingsModel(swipes = mapOf("task" to RowSwipe("complete", "select")))) {
                    val stack by nav.stack.collectAsState()
                    PageStack(stack, ui, onBack = { nav.back() }, onLeaving = nav::leaving, onLeft = nav::left) { route, pageUi, under ->
                        val list = rememberLazyListState()
                        DisposableEffect(Unit) {
                            made += route
                            lists[route] = list
                            onDispose { below.remove(route) }
                        }
                        below[route] = under
                        nonces += Triple(route, pageUi.describe, pageUi.flash)
                        LazyColumn(Modifier.fillMaxSize().testTag("page-${route.tag}"), list) {
                            items((0 until 60).map { "${route.tag}-$it" }, key = { it }) { id ->
                                val task = remember(id) { Task(id, id, done = false, listId = "l") }
                                val check = { t: Task, _: Boolean -> checked += t.id }
                                SwipeRow(task, pageUi, check, Modifier.testTag("swipe-$id")) {
                                    TaskRow(task, pageUi, onOpen = { opened += id }, onCheck = check)
                                }
                            }
                        }
                    }
                }
            }
        }
        step()
    }

    private fun step(ms: Long = 16) {
        rule.mainClock.advanceTimeBy(ms)
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        rule.mainClock.advanceTimeByFrame()
    }

    private fun event(progress: Float, edge: Int) = BackEventCompat(progress * 300f, 400f, progress, edge)

    private fun gesture(progress: Float, edge: Int = BackEventCompat.EDGE_LEFT) {
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackStarted(event(0f, edge)) }
        step()
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackProgressed(event(progress, edge)) }
        step()
        step()
    }

    private fun back() = rule.runOnUiThread { activity.onBackPressedDispatcher.onBackPressed() }
    private fun cancel() = rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackCancelled() }
    private fun drawn(route: Route) = rule.onNodeWithTag("page-${route.tag}").fetchSemanticsNode().boundsInRoot

    /** Today, scrolled, with a list over it (as an area's page opens one). */
    private fun twoPages(motion: Motion = Motion(), follows: Boolean = true, dev: DevState = DevState().withoutBackStyles().with(DevSwitches.PredictiveBack, follows)) {
        show(motion, follows, dev)
        rule.runOnUiThread { runBlocking { lists.getValue(Route.Today).scrollToItem(20) } }
        step()
        rule.runOnUiThread { nav.go(garden) }
        step()
        step()
        made.clear()
    }

    // @feature:views.phone-bar
    @Test
    fun aPageShrinksUnderTheBackGestureOverTheOneBelow() {
        twoPages()
        assertNull(below[Route.Today])
        gesture(1f)
        assertEquals(412f * PEEK_SCALE, drawn(garden).width, 1f)
        assertEquals(mapOf(Route.Today to true, garden to false), below)
        assertEquals(20, lists.getValue(Route.Today).firstVisibleItemIndex)
        // TalkBack reads only the page on top, and only its rows are the app's.
        assertEquals(0, rule.onAllNodesWithTag("page-${Route.Today.tag}").fetchSemanticsNodes().size)
        assertTrue(ui.rowBounds.keys.all { it.startsWith(garden.tag) })
    }

    @Test
    fun aGestureTakenBackLeavesThePageWhereItWas() {
        twoPages()
        gesture(0.6f)
        cancel()
        repeat(4) { step(200) }
        assertEquals(412f, drawn(garden).width, 0.01f)
        assertEquals(mapOf(garden to false), below.toMap())
        assertEquals(listOf(Route.Today, garden), nav.stack.value)
        assertTrue(ui.rowBounds.isNotEmpty())
    }

    @Test
    fun lettingGoGoesBackToThePageThatWasDrawnBelow() {
        twoPages()
        gesture(1f)
        val shown = lists.getValue(Route.Today)
        back()
        step(60)
        assertEquals("still leaving", garden, nav.current)
        repeat(3) { step(200) }
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
        assertEquals("made once, for the gesture", listOf<Route>(Route.Today), made.toList())
        assertEquals(shown, lists.getValue(Route.Today))
        assertEquals(20, shown.firstVisibleItemIndex)
        assertEquals(mapOf<Route, Boolean>(Route.Today to false), below.toMap())
        assertEquals(412f, drawn(Route.Today).width, 0.01f)
        // The card opens from these: the rows on screen, though nothing moved them since.
        assertTrue(ui.rowBounds.isNotEmpty())
        assertTrue(ui.rowBounds.keys.all { it.startsWith(Route.Today.tag) })
        assertEquals(ui.rowBounds.keys.toSet(), ui.rowLines.keys.toSet())
    }

    @Test
    fun aSecondBackWhileAPageLeavesIsForTheOneBelow() {
        twoPages()
        rule.runOnUiThread { nav.go(Route.List("shed")) }
        step()
        step()
        assertEquals(3, nav.stack.value.size)
        gesture(1f)
        back()
        step(30)
        back()
        repeat(3) { step(200) }
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
    }

    @Test
    fun aSecondGestureHeldUntilThePageIsGoneTakesOnlyTheNextOne() {
        twoPages()
        rule.runOnUiThread {
            nav.go(Route.List("shed"))
            nav.go(Route.List("roof"))
        }
        step()
        step()
        gesture(1f)
        back()
        step(30)
        gesture(1f)
        repeat(3) { step(200) }
        assertEquals(Route.List("shed"), nav.current)
        back()
        repeat(3) { step(200) }
        assertEquals(listOf(Route.Today, garden), nav.stack.value)
    }

    @Test
    fun aPageIsAtRestAfterTwoBacks() {
        twoPages()
        rule.runOnUiThread {
            nav.go(Route.List("shed"))
            nav.go(Route.List("roof"))
        }
        step()
        step()
        gesture(1f)
        back()
        step(30)
        back()
        repeat(3) { step(200) }
        assertEquals(listOf(Route.Today, garden), nav.stack.value)
        assertEquals(412f, drawn(garden).width, 0.01f)
    }

    // @feature:tasks.swipe-actions
    @Test
    fun aRowOfThePageThatCameBackIsTickedByItsSwipe() {
        twoPages()
        gesture(1f)
        back()
        repeat(3) { step(200) }
        rule.onNodeWithTag("swipe-${Route.Today.tag}-22").performTouchInput { swipeRight(startX = 100f, endX = 390f) }
        repeat(8) { step(200) }
        assertEquals(listOf("${Route.Today.tag}-22"), checked.toList())
    }

    @Test
    fun nothingPlaysAgainOnThePageThatCameBack() {
        ui.describe = 5L
        ui.flash = "x" to 3L
        twoPages()
        gesture(1f)
        back()
        repeat(3) { step(200) }
        assertEquals("the same all along", 1, nonces.filter { it.first == Route.Today }.size)
    }

    @Test
    fun aPageOnItsWayOutTakesNoTaps() {
        twoPages()
        gesture(1f)
        back()
        step(60)
        assertEquals(garden, nav.current)
        rule.onRoot().performTouchInput { down(center); up() }
        repeat(3) { step(200) }
        assertEquals(emptyList<String>(), opened.toList())
    }

    @Test
    fun withoutAGestureBackIsAtOnce() {
        twoPages()
        back()
        step()
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
        assertEquals(20, lists.getValue(Route.Today).firstVisibleItemIndex)
    }

    @Test
    fun withReducedMotionThePageStaysStill() = staysStill(Motion(reduced = true), follows = true)

    @Test
    fun withTheSwitchOffThePageStaysStill() = staysStill(Motion(), follows = false)

    private fun staysStill(motion: Motion, follows: Boolean) {
        twoPages(motion, follows)
        gesture(1f)
        assertEquals(412f, drawn(garden).width, 0.01f)
        assertNull(below[Route.Today])
        back()
        step()
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
    }

    private lateinit var cards: BarCardState
    private var open = true

    /** The bar's card, open and settled, with Back wired as App.kt has it. */
    private fun barCard(follows: Boolean) {
        rule.mainClock.autoAdvance = false
        rule.setContent {
            root = LocalView.current
            val scope = rememberCoroutineScope()
            cards = remember { BarCardState(scope).also { it.open(BarCard.Browse) } }
            CompositionLocalProvider(LocalDev provides DevState().with(DevSwitches.PredictiveBack, follows)) {
                FollowBack(true, { cards.back(peekProgress(it)) }, { cards.back(null) }) {
                    open = false
                    cards.close()
                }
            }
        }
        repeat(4) { step(200) }
    }

    @Test
    fun withTheSwitchOffTheBarsCardOnlyCloses() {
        barCard(follows = false)
        gesture(1f)
        assertEquals(1f, cards.e, 0f)
        back()
        step()
        assertFalse(open)
        repeat(5) { step(200) }
        assertNull(cards.shown)
    }

    @Test
    fun theBarsCardStartsToCloseUnderTheGestureAndComesBack() {
        barCard(follows = true)
        assertEquals(1f, cards.e, 0f)
        gesture(1f)
        assertEquals(PEEK_SCALE, cards.e, 0.001f)
        cancel()
        repeat(4) { step(200) }
        assertEquals(1f, cards.e, 0f)
        // Begun while the card still opens: it goes on from there, and rests at one of Browse's heights.
        cards.halfPx = 300f
        cards.tallPx = 600f
        cards.browseH = 520f
        cards.e = 0.5f
        gesture(1f)
        assertEquals(0.5f * PEEK_SCALE, cards.e, 0.001f)
        cancel()
        repeat(4) { step(200) }
        assertEquals(1f, cards.e, 0f)
        assertEquals(600f, cards.browseH, 0f)
        gesture(1f)
        back()
        step()
        assertFalse(open)
        assertTrue("goes on from where it is", cards.e in 0.5f..PEEK_SCALE)
        repeat(5) { step(200) }
        assertNull(cards.shown)
    }

    private fun trying(style: String) = DevState().with(DevSwitches.BackPages, style)

    /** Where a page's middle is drawn (its semantics are cut to the screen). */
    private fun left(route: Route) = rule.onNodeWithTag("page-${route.tag}").fetchSemanticsNode().positionInRoot.x

    // @feature:views.phone-bar
    @Test
    fun aStyleBeingTriedMovesThePageWithoutPredictiveBack() {
        twoPages(dev = trying("A"))
        gesture(0.3f)
        assertEquals("half of the maximum, which is half the width", 103f, left(garden), 1f)
        gesture(0.3f, BackEventCompat.EDGE_LEFT)
        cancel()
        repeat(4) { step(200) }
        assertEquals(0f, left(garden), 0.01f)
        assertEquals(mapOf(garden to false), below.toMap())
        // From the right edge: the other way.
        gesture(0.6f, BackEventCompat.EDGE_RIGHT)
        assertEquals(-206f, left(garden), 1f)
        back()
        repeat(3) { step(200) }
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
        assertEquals(412f, drawn(Route.Today).width, 0.01f)
    }

    @Test
    fun caughtOnItsWayBackAPageGoesOnFromThere() {
        twoPages(dev = trying("B"))
        gesture(0.3f)
        cancel()
        step(48)
        val at = left(garden)
        assertTrue("on its way: $at", at in 5f..205f)
        gesture(0.05f)
        assertTrue("from $at, not from the edge: ${left(garden)}", left(garden) >= at * 0.7f)
        cancel()
        repeat(4) { step(200) }
        assertEquals(0f, left(garden), 0.01f)
    }

    @Test
    fun atTheMaximumOfAStyleThePageBelowIsReadyWhenLetGo() {
        twoPages(dev = trying("A"))
        gesture(1f)
        back()
        repeat(3) { step(200) }
        assertEquals(20, lists.getValue(Route.Today).firstVisibleItemIndex)
        assertTrue(ui.rowBounds.keys.all { it.startsWith(Route.Today.tag) })
    }

    @Test
    fun aStyleStaysStillWithReducedMotion() {
        twoPages(Motion(reduced = true), dev = trying("B"))
        gesture(1f)
        assertEquals(0f, left(garden), 0f)
        back()
        step()
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
    }

    private fun slide(vararg five: Int) = SlideTuning.Pages.set(trying(BackSlide.PICK), five.toList())

    // q18ditIG: from either edge both pages go to the right.
    // @feature:views.phone-bar
    @Test
    fun slideTakesBothPagesToTheRightFromEitherEdge() {
        twoPages(dev = slide(100, 30, 0, 100, 0))
        for (edge in listOf(BackEventCompat.EDGE_LEFT, BackEventCompat.EDGE_RIGHT)) {
            gesture(0.5f, edge)
            assertEquals(206f, left(garden), 1f)
            assertEquals(mapOf(Route.Today to true, garden to false), below)
            cancel()
            step(32)
            assertTrue("back the same way: ${left(garden)}", left(garden) in 1f..206f)
            repeat(4) { step(200) }
            assertEquals(0f, left(garden), 0.01f)
            assertEquals(mapOf(garden to false), below.toMap())
        }
        gesture(0.5f, BackEventCompat.EDGE_RIGHT)
        back()
        step(48)
        assertTrue("on to the right: ${left(garden)}", left(garden) > 206f)
        repeat(3) { step(200) }
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
        assertEquals(0f, left(Route.Today), 0.01f)
    }

    @Test
    fun theBackButtonSlidesToo() {
        twoPages(dev = slide(40, 30, 0, 60, 0))
        back()
        repeat(3) { step() }
        step(80)
        assertEquals("still leaving", listOf(Route.Today, garden), nav.stack.value)
        assertTrue("on its way: ${left(garden)}", left(garden) in 5f..411f)
        assertEquals(true, below[Route.Today])
        repeat(3) { step(200) }
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
        assertEquals(20, lists.getValue(Route.Today).firstVisibleItemIndex)
        assertEquals(0f, left(Route.Today), 0.01f)
    }

    @Test
    fun slideStaysStillWithReducedMotion() {
        twoPages(Motion(reduced = true), dev = slide(100, 30, 0, 60, 0))
        gesture(1f)
        assertEquals(0f, left(garden), 0f)
        back()
        step()
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
    }

    @Test
    fun whileAPageSlidesOffTheOneBelowTakesNoTaps() {
        twoPages(dev = slide(100, 30, 0, 60, 0))
        back()
        repeat(3) { step() }
        step(130)
        assertTrue("uncovered: ${left(garden)}", left(garden) in 100f..411f)
        rule.onRoot().performTouchInput { click(androidx.compose.ui.geometry.Offset(60f, 400f)) }
        repeat(3) { step(200) }
        assertEquals(emptyList<String>(), opened)
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
        // (And then it does.)
        rule.onRoot().performTouchInput { click(androidx.compose.ui.geometry.Offset(60f, 400f)) }
        repeat(3) { step(200) }
        assertEquals(1, opened.size)
    }

    // 7L1Metih: the usual one, from either edge.
    // @feature:views.phone-bar
    @Test
    fun signalStopsAfter12Percent() {
        twoPages(dev = DevState())
        for (edge in listOf(BackEventCompat.EDGE_LEFT, BackEventCompat.EDGE_RIGHT)) {
            gesture(1f, edge)
            assertEquals(0.12f * 412f, left(garden), 0.5f)
            // (The page below says nothing to a screen reader.)
            assertEquals(0f, rule.onNodeWithTag("page-${Route.Today.tag}", useUnmergedTree = true).fetchSemanticsNode().positionInRoot.x, 0.5f)
            cancel()
            repeat(4) { step(200) }
            assertEquals(0f, left(garden), 0.01f)
            assertEquals(mapOf(garden to false), below.toMap())
        }
        gesture(0.3f)
        val held = left(garden)
        back()
        step(48)
        assertTrue("on from $held: ${left(garden)}", left(garden) in held..50f)
        repeat(3) { step(200) }
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
        assertEquals(0f, left(Route.Today), 0.01f)
    }

    /** Taken back it's fast at first (at an even pace it would still be past the middle here); let go, only what's left of the way is played. */
    // @feature:views.phone-bar
    @Test
    fun signalIsBackSoonAndLetGoPlaysOnlyTheRest() {
        twoPages(dev = DevState())
        gesture(1f)
        cancel()
        step(80)
        assertTrue("nearly back: ${left(garden)}", left(garden) in 0.5f..24f)
        repeat(3) { step(200) }
        assertEquals(0f, left(garden), 0.01f)
        gesture(0.6f)
        back()
        step(100)
        step()
        assertEquals("gone in what was left of the 200 ms", listOf<Route>(Route.Today), nav.stack.value)
    }

    @Test
    fun theBackButtonPlaysSignalsTooInAFifthOfASecond() {
        twoPages(dev = trying(BackShift.PICK))
        back()
        repeat(3) { step() }
        step(80)
        assertEquals("still leaving", listOf(Route.Today, garden), nav.stack.value)
        assertTrue("on its way: ${left(garden)}", left(garden) in 5f..50f)
        // (It takes no taps meanwhile.)
        rule.onRoot().performTouchInput { click(androidx.compose.ui.geometry.Offset(60f, 400f)) }
        step(150)
        step()
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
        assertEquals(emptyList<String>(), opened)
    }

    // A place of the bar tapped while the page slides off: that Back counts.
    // @feature:views.phone-bar
    @Test
    fun aBackIsNotLostWhenAnotherViewOpensWhileThePageSlidesOff() {
        twoPages(dev = trying(BackSlide.PICK))
        back()
        repeat(3) { step() }
        step(80)
        assertEquals("still leaving", garden, nav.current)
        rule.runOnUiThread { nav.go(Route.Upcoming) }
        repeat(3) { step(200) }
        assertEquals(listOf(Route.Today, Route.Upcoming), nav.stack.value)
        assertEquals(0f, left(Route.Upcoming), 0.01f)
        back()
        repeat(4) { step(200) }
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
    }

    private fun twoBacks(style: String) {
        twoPages(dev = trying(style))
        rule.runOnUiThread { nav.go(Route.List("shed")) }
        step()
        step()
        back()
        repeat(4) { step() }
        back()
        repeat(4) { step(200) }
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
        assertEquals(0f, left(Route.Today), 0.01f)
    }

    @Test
    fun aSecondBackInSlideIsForTheOneBelow() = twoBacks(BackSlide.PICK)

    @Test
    fun aSecondBackInSignalIsForTheOneBelow() = twoBacks(BackShift.PICK)

    @Test
    fun signalIsCaughtOnItsWayBack() {
        twoPages(dev = trying(BackShift.PICK))
        gesture(0.8f)
        cancel()
        step(48)
        val caught = left(garden)
        assertTrue("on its way back: $caught", caught in 1f..49f)
        gesture(0.2f)
        assertTrue("on from there: ${left(garden)} from $caught", left(garden) in 1f..50f)
        cancel()
        repeat(4) { step(200) }
        assertEquals(0f, left(garden), 0.01f)
        assertEquals(listOf(Route.Today, garden), nav.stack.value)
    }

    @Test
    fun signalStaysStillWithReducedMotion() {
        twoPages(Motion(reduced = true), dev = trying(BackShift.PICK))
        gesture(1f)
        assertEquals(0f, left(garden), 0f)
        back()
        step()
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
    }
}
