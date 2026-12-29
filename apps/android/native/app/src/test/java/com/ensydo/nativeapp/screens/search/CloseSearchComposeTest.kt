package com.ensydo.nativeapp.screens.search

import android.content.res.Configuration
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.WindowInfo
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.FloatSearchContent
import com.ensydo.nativeapp.ui.SearchPick
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The lifted search closed by a swipe down and by closing the keyboard, and when neither does. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CloseSearchComposeTest : NotesComposeTest() {
    private fun tasks(n: Int) = (1..n).map { Hit(TaskRow("t$it", "Task $it", false, "inbox"), emptyList(), null, 0) }
    private val recent = SearchModel(query = "", tasks = tasks(3), hiddenTasks = 0, lists = emptyList(), tags = listOf("garden"), hiddenTags = 0, recent = true)
    private var model by mutableStateOf(recent)
    private var chips by mutableStateOf(emptyList<FilterOption>())
    private var keys by mutableStateOf(false)

    /** The window as Android would have it: a turn and a dialog's focus don't come by themselves here. */
    private val window = object : WindowInfo {
        override var isWindowFocused by mutableStateOf(true)
        override var containerSize by mutableStateOf(IntSize(1236, 2745))
    }
    private var closed = 0
    private lateinit var view: View

    private fun show(initial: String = "") {
        rule.setContent {
            val config = Configuration(LocalConfiguration.current)
            config.hardKeyboardHidden = if (keys) Configuration.HARDKEYBOARDHIDDEN_NO else Configuration.HARDKEYBOARDHIDDEN_YES
            CompositionLocalProvider(LocalConfiguration provides config, LocalWindowInfo provides window) { EnsydoTheme {
                view = LocalView.current
                FloatSearchContent(
                    initial, model, chips, SearchPick({}, {}),
                    onType = {}, onPick = { "" }, onUnpick = {}, onRemember = {}, onClose = { closed++ },
                    searches = listOf(RecentSearch(emptyList(), "dentist")),
                    places = listOf(BarChoice("trip", ChoiceKind.List, "Trip to Lisbon")),
                )
            } }
        }
        rule.waitForIdle()
    }

    private fun keyboard(px: Int) {
        rule.runOnUiThread {
            val ime = WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, px)).setVisible(WindowInsetsCompat.Type.ime(), px > 0).build()
            ViewCompat.dispatchApplyWindowInsets(view, ime)
        }
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
    }

    private fun found(n: Int) = recent.copy(query = "task", recent = false, tasks = tasks(n), tags = emptyList())

    private fun fieldTop() = rule.onNodeWithTag("search-input").fetchSemanticsNode().boundsInRoot.top

    // What's there with nothing typed is said: tasks, lists and tags opened here, not all of them and no results.
    // @feature:search.recent
    @Test
    fun theRecentOnesAreUnderHeadings() {
        show()
        val order = listOf("Recent tasks", "Task 1", "Recent lists", "Trip to Lisbon", "Tags").map { rule.onNodeWithText(it, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.top }
        assertEquals(order.sorted(), order)
        for (h in listOf("Recent tasks", "Recent lists", "Tags")) rule.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading) and hasText(h)).assertExists()
        rule.onNodeWithTag("search-more").performClick()
        rule.onNodeWithText("Recent searches").assertExists()
    }

    // One Back takes the keyboard and the search away: the keyboard's own Back is all that's heard of it.
    // @feature:search.recent
    @Test
    fun theKeyboardClosedWithNothingTypedClosesTheSearch() {
        show()
        keyboard(900)
        assertEquals(0, closed)
        keyboard(0)
        assertEquals(1, closed)
    }

    // @feature:search.search
    @Test
    fun withWordsAFilterOrItsPageItStays() {
        show()
        keyboard(900)
        rule.onNodeWithTag("search-filter-button").performClick()
        keyboard(0)
        rule.onNodeWithText("Filter by").assertExists()
        rule.onNodeWithTag("search-filter-button").performClick()
        keyboard(900)
        chips = listOf(FilterOption(FilterKind.List, "in:trip", "Trip to Lisbon"))
        keyboard(0)
        chips = emptyList()
        keyboard(900)
        rule.onNodeWithTag("search-input").performTextInput("task")
        model = found(3)
        keyboard(0)
        rule.onNodeWithText("Task 1").assertExists()
        assertEquals(0, closed)
    }

    // The keyboard's Search with nothing typed only puts it away, to look at the recent ones.
    // @feature:search.recent
    @Test
    fun searchOnTheKeyboardLeavesTheRecentOnes() {
        show()
        keyboard(900)
        rule.onNodeWithTag("search-input").performImeAction()
        keyboard(0)
        assertEquals(0, closed)
    }

    // @feature:search.recent
    @Test
    fun aDialogOrAnotherAppThatTakesTheKeyboardDoesNot() {
        show()
        keyboard(900)
        window.isWindowFocused = false
        keyboard(0)
        window.isWindowFocused = true
        rule.mainClock.advanceTimeBy(2_000)
        assertEquals(0, closed)
    }

    // @feature:search.recent
    @Test
    fun aTurnThatTakesTheKeyboardDoesNot() {
        show()
        keyboard(900)
        window.containerSize = IntSize(2745, 1236)
        rule.waitForIdle()
        keyboard(0)
        assertEquals(0, closed)
    }

    // @feature:search.recent
    @Test
    fun withKeysOfItsOwnTheScreensKeyboardMayGo() {
        keys = true
        show()
        keyboard(900)
        keyboard(0)
        assertEquals(0, closed)
    }

    // @feature:search.recent
    @Test
    fun scrollingTheRecentOnesClosesNothing() {
        model = recent.copy(tasks = tasks(30))
        show()
        keyboard(900)
        rule.onNodeWithTag("search-more").performClick()
        rule.onNodeWithTag("search-recents").performTouchInput { swipeUp() }
        rule.onNodeWithTag("search-recents").performTouchInput { swipeUp() }
        rule.waitForIdle()
        val top = fieldTop()
        // Back up a little: the list's own, the card stays.
        rule.onNodeWithTag("search-recents").performTouchInput { swipeDown(startY = centerY, endY = centerY + 200f, durationMillis = 400) }
        rule.waitForIdle()
        assertEquals(top, fieldTop(), 1f)
        // (The field left would take the keyboard along.)
        rule.onNodeWithTag("search-input").assertIsFocused()
        assertEquals(0, closed)
    }

    /** A finger down on [tag] and [far] further down, still there. */
    private fun pull(tag: String, far: Dp) = rule.onNodeWithTag(tag).performTouchInput {
        down(Offset(centerX / 2, centerY))
        repeat(20) { moveBy(Offset(0f, far.toPx() / 20)) }
    }

    // @feature:search.search
    @Test
    fun theCardFollowsTheFingerAndSpringsBack() {
        show()
        val top = fieldTop()
        for (from in listOf("search-recents", "search-input")) {
            pull(from, 60.dp)
            val by = (fieldTop() - top) / rule.density.density
            assertTrue("$from: $by", by > 35f && by <= 60f)
            // Held still, then let go.
            rule.onNodeWithTag(from).performTouchInput { advanceEventTime(500); moveBy(Offset(0f, 1f)); up() }
            rule.waitForIdle()
            assertEquals(from, top, fieldTop(), 1f)
        }
        rule.onNodeWithTag("search-input").assertIsFocused()
        assertEquals(0, closed)
    }

    // @feature:search.search
    @Test
    fun swipedDownItCloses() {
        show()
        rule.onNodeWithTag("search-recents").performTouchInput { swipeDown(startY = 40f, endY = 40f + 300.dp.toPx(), durationMillis = 300) }
        rule.waitForIdle()
        assertEquals(1, closed)
    }

    // @feature:search.search
    @Test
    fun aFlickOnTheFieldClosesItWithWordsTypedToo() {
        model = found(3)
        show("task")
        rule.onNodeWithTag("search-input").performTouchInput { swipeDown(startY = centerY, endY = centerY + 90.dp.toPx(), durationMillis = 80) }
        rule.waitForIdle()
        assertEquals(1, closed)
    }

    // The results scroll first; from their top the same finger takes the card along.
    // @feature:search.search
    @Test
    fun resultsScrolledDownScrollUpBeforeTheCardMoves() {
        model = found(40)
        show("task")
        val list = hasScrollAction() and hasAnyAncestor(hasTestTag("search-results"))
        rule.onNode(list).performTouchInput { swipeUp() }
        rule.waitForIdle()
        val top = fieldTop()
        rule.onNode(list).performTouchInput { down(center); repeat(10) { moveBy(Offset(0f, 20f)) } }
        assertEquals(top, fieldTop(), 1f)
        rule.onNode(list).performTouchInput { repeat(60) { moveBy(Offset(0f, 60f)) } }
        assertTrue(fieldTop() > top + 100f)
        rule.onNode(list).performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(1, closed)
    }

    private val results get() = rule.onNode(hasScrollAction() and hasAnyAncestor(hasTestTag("search-results")))

    // Pulled and pushed back up, the finger has the list again: what it does then is the list's own.
    // @feature:search.search
    @Test
    fun pushedBackUpTheSameFingerFlicksTheList() {
        model = found(60)
        show("task")
        val top = fieldTop()
        results.performTouchInput {
            down(Offset(centerX, 60f))
            repeat(10) { moveBy(Offset(0f, 30f)) }
            repeat(10) { moveBy(Offset(0f, -30f)) }
        }
        results.performTouchInput { repeat(20) { moveBy(Offset(0f, -40f)) } }
        // Down again, fast, the list far from its top.
        results.performTouchInput { repeat(4) { moveBy(Offset(0f, 50f), 8) }; up() }
        rule.waitForIdle()
        assertEquals(top, fieldTop(), 1f)
        assertEquals(0, closed)
    }

    // The keyboard goes as it leaves, and gives a long card more height: that goes down too.
    // @feature:search.search
    @Test
    fun aLongCardIsOutOfSightWhenItsGone() {
        model = found(60)
        show("task")
        keyboard(900)
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("search-input").performTouchInput { swipeDown(startY = centerY, endY = centerY + 90.dp.toPx(), durationMillis = 80) }
        rule.mainClock.advanceTimeByFrame()
        assertEquals(0, closed)
        rule.runOnUiThread { ViewCompat.dispatchApplyWindowInsets(view, WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE).build()) }
        rule.mainClock.advanceTimeBy(1_000)
        assertEquals(1, closed)
        val card = rule.onNodeWithTag("search-results").fetchSemanticsNode().positionInRoot.y
        assertTrue("$card of ${view.height}", card >= view.height)
    }

    // Taken by the system (its way home, its Back), however far down: that's not letting go.
    // @feature:search.search
    @Test
    fun aPullTheSystemTakesGoesBackUp() {
        show()
        val top = fieldTop()
        for (from in listOf("search-recents", "search-input")) {
            pull(from, 250.dp)
            rule.onNodeWithTag(from).performTouchInput { cancel() }
            rule.waitForIdle()
            assertEquals(from, top, fieldTop(), 1f)
        }
        assertEquals(0, closed)
    }

    // A pen writes in the field, and the keyboard makes room for it; tapped with one, it's a keyboard as ever.
    // @feature:search.recent
    @Test
    fun aPenThatWritesKeepsTheSearchAndOneThatTappedDoesNot() {
        show()
        keyboard(900)
        pen(MotionEvent.ACTION_DOWN)
        keyboard(0)
        pen(MotionEvent.ACTION_UP)
        assertEquals(0, closed)
        keyboard(900)
        keyboard(0)
        assertEquals(1, closed)
    }

    private val penDown = SystemClock.uptimeMillis()

    /** A pen on the field. */
    private fun pen(action: Int) {
        val at = rule.onNodeWithTag("search-input").fetchSemanticsNode().boundsInRoot.center
        val tip = MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_STYLUS }
        val where = MotionEvent.PointerCoords().apply { x = at.x; y = at.y; pressure = 1f }
        rule.runOnUiThread {
            view.dispatchTouchEvent(MotionEvent.obtain(penDown, penDown + 50, action, 1, arrayOf(tip), arrayOf(where), 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_STYLUS, 0))
        }
        rule.waitForIdle()
    }

    // TalkBack scrolls as "user input" too: with no finger the card stays.
    @Test
    fun talkBackScrollingPastTheTopLeavesTheCard() {
        model = found(40)
        show("task")
        val top = fieldTop()
        rule.onNode(hasScrollAction() and hasAnyAncestor(hasTestTag("search-results"))).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, -400f) }
        rule.waitForIdle()
        assertEquals(top, fieldTop(), 1f)
        assertEquals(0, closed)
    }
}
