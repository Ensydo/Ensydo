package com.ensydo.nativeapp.ui

import android.graphics.Canvas
import android.graphics.Color
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.InputModeManager
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.withKeyDown
import androidx.compose.ui.unit.dp
import androidx.core.graphics.createBitmap
import androidx.core.graphics.get
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesComposeTest
import kotlin.math.cos
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

/** Where a hardware keyboard's focus is as the card opens over a list, and in a pager (eTJgNVCf). */
@OptIn(ExperimentalTestApi::class, ExperimentalComposeUiApi::class)
@Config(qualifiers = "w412dp-h892dp-xhdpi")
class KeyFocusTest : NotesComposeTest() {
    private var open by mutableStateOf<TaskRow?>(null)
    private lateinit var keys: InputModeManager
    private lateinit var view: View

    private fun show(content: @Composable () -> Unit) {
        rule.setContent {
            EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
                keys = LocalInputModeManager.current
                view = LocalView.current
                content()
            }
        }
        rule.runOnUiThread { keys.requestInputMode(InputMode.Keyboard) }
        rule.waitForIdle()
    }

    private var touched = false

    private fun list() = show {
        val input = LocalInputModeManager.current
        val touch = object : InputModeManager {
            override val inputMode get() = if (touched) InputMode.Touch else input.inputMode
            override fun requestInputMode(inputMode: InputMode) = false
        }
        CompositionLocalProvider(LocalPageFocus provides rememberPageFocus(), LocalInputModeManager provides touch) {
            Box(Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 64.dp)) {
                    items(listOf("a", "b", "c"), key = { it }) { id -> Box(Modifier.fillMaxWidth().height(48.dp).tap { open = TaskRow(id, id, done = false, listId = "inbox") }.testTag("row-$id")) }
                }
                open?.let { task -> key(task.id) {
                    TaskCardOverlay(
                        req = remember(task) { CardRequest(task, CardOrigin.None) },
                        listName = "Inbox",
                        inInbox = true,
                        rowRect = { null },
                        onSave = {},
                        onRename = { _, _ -> },
                        onDone = { open = null },
                        onCheckOff = {},
                        onUncheck = {},
                    )
                } }
            }
        }
    }

    private fun focused(): String? = rule.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Focused, true), useUnmergedTree = true)
        .fetchSemanticsNodes().firstOrNull()?.config?.getOrNull(SemanticsProperties.TestTag)

    private fun key(key: Key, shift: Boolean = false) {
        rule.onRoot().performKeyInput { if (shift) withKeyDown(Key.ShiftLeft) { pressKey(key) } else pressKey(key) }
        rule.waitForIdle()
    }

    private fun focus(tag: String) {
        rule.onNodeWithTag(tag).performSemanticsAction(SemanticsActions.RequestFocus)
        rule.waitForIdle()
    }

    // @feature:tasks.open-details
    @Test
    fun aCardOpenedFromTheKeyboardHasItsFocusAndTheRowGetsItBack() {
        list()
        focus("row-b")
        key(Key.Enter)
        assertEquals("card-check", focused())
        val walked = (1..30).map { key(Key.Tab); focused() }
        assertTrue("$walked", "card-title" in walked && "detail-more" in walked)
        assertTrue("$walked", walked.none { it == null || it.startsWith("row-") })
        repeat(30) { key(Key.Tab, shift = true) }
        assertEquals("card-check", focused())
        rule.runOnUiThread { open = null }
        rule.waitForIdle()
        rule.onNodeWithTag("row-b").assertIsFocused()
    }

    // @feature:tasks.open-details
    @Test
    fun theRowGetsTheFocusBackAfterACardThatOpenedAnother() {
        list()
        focus("row-b")
        key(Key.Enter)
        rule.runOnUiThread { open = TaskRow("sub", "sub", done = false, listId = "inbox") }
        rule.waitForIdle()
        assertEquals("card-check", focused())
        rule.runOnUiThread { open = null }
        rule.waitForIdle()
        rule.onNodeWithTag("row-b").assertIsFocused()
    }

    // @feature:tasks.open-details
    @Test
    fun aCardOpenedWithAFingerTakesNoFocus() {
        // (Robolectric's window is never in touch mode.)
        touched = true
        list()
        rule.runOnUiThread { open = TaskRow("b", "b", done = false, listId = "inbox") }
        rule.waitForIdle()
        assertEquals(null, focused())
    }

    // @feature:tasks.open-details
    @Test
    fun theFirstKeyAfterAFingerGoesToTheCardNotTheVeil() {
        touched = true
        list()
        rule.runOnUiThread { open = TaskRow("b", "b", done = false, listId = "inbox") }
        rule.waitForIdle()
        // Android hands the window's focus out anew as a key ends the touch mode.
        rule.runOnUiThread {
            touched = false
            view.clearFocus()
            view.requestFocus()
        }
        rule.waitForIdle()
        assertEquals("card-check", focused())
    }

    // @feature:calendar.views
    @Test
    fun tabStaysOnThePageThatShows() {
        val pager = PagerState(1) { 3 }
        show {
            Column {
                Box(Modifier.size(48.dp).tap {}.testTag("head"))
                HorizontalPager(pager, Modifier.fillMaxWidth().height(100.dp), beyondViewportPageCount = 1) { page ->
                    Box(Modifier.onlyInSight(pager, page)) { Box(Modifier.size(48.dp).tap {}.testTag("page-$page")) }
                }
            }
        }
        focus("head")
        key(Key.Tab)
        assertEquals("page-1", focused())
        assertEquals(1, pager.currentPage)
    }

    @Test
    fun aRoundButtonsRingGoesAllTheWayRound() {
        show { Box(Modifier.fillMaxSize().background(androidx.compose.ui.graphics.Color.White)) { PressBox({}, Modifier.size(44.dp).testTag("round"), CircleShape) {} } }
        focus("round")
        val map = createBitmap(view.width, view.height)
        rule.runOnUiThread { view.draw(Canvas(map)) }
        val at = rule.onNodeWithTag("round").fetchSemanticsNode().boundsInRoot
        val r = at.width / 2 - 2f
        val inked = (0 until 360 step 15).count { a ->
            val rad = Math.toRadians(a.toDouble())
            Color.luminance(map[(at.center.x + r * cos(rad)).toInt(), (at.center.y + r * sin(rad)).toInt()]) < 0.3f
        }
        assertEquals(24, inked)
    }

    /** Material's mark filled the whole strip, for a finger as for a keyboard; Robolectric draws only the keyboard's. */
    @Test
    fun aSheetsHandleHasARingForAKeyboardNotAFilledStrip() {
        lateinit var input: InputModeManager
        show { EnsydoSheet(visible = true, onDismiss = {}) { input = LocalInputModeManager.current; SheetHead("Tags") } }
        val handle = rule.onNodeWithContentDescription("Close")
        // The handle as drawn.
        fun look(): List<Int> {
            val window = checkNotNull(ShadowDialog.getLatestDialog().window).decorView
            val map = createBitmap(window.width, window.height)
            rule.runOnUiThread { window.draw(Canvas(map)) }
            val at = handle.fetchSemanticsNode().boundsInRoot
            return (at.left.toInt() until at.right.toInt()).flatMap { x -> (at.top.toInt() until at.bottom.toInt()).map { y -> map[x, y] } }
        }
        val before = look()
        rule.runOnUiThread { input.requestInputMode(InputMode.Keyboard) }
        handle.performSemanticsAction(SemanticsActions.RequestFocus)
        rule.waitForIdle()
        val ring = before.zip(look()).count { (a, b) -> a != b }
        assertTrue("$ring of ${before.size}", ring in 1..before.size / 10)
    }
}
