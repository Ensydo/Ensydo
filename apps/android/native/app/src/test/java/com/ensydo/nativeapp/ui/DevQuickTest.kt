package com.ensydo.nativeapp.ui

import android.content.Context
import android.view.View
import android.view.ViewTreeObserver
import android.view.WindowManager
import android.view.inspector.WindowInspector
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The button over the app that opens Settings › Developer and goes back (V0rpCec4). */
class DevQuickTest : NotesComposeTest() {
    private val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("quick-test", Context.MODE_PRIVATE)
    private val room = IntRect(10, 50, 410, 850)
    private val on = DevState(shown = true).with(DevSwitches.QuickAccess, true)
    private val developer = Route.SettingsPage(DEVELOPER)
    private val nav = Nav()
    private val ui = Chrome()
    private var dev by mutableStateOf(on)
    private var sheet by mutableStateOf(false)
    private var cardsAsked = 0

    @Test
    fun itSettlesAtTheNearestSideWithinItsRoom() {
        val left = QuickPlace.near(IntOffset(150, 450), room, 48)
        assertTrue(left.left)
        assertEquals(IntOffset(10, 450), left.at(room, 48))
        assertEquals(IntOffset(362, 450), QuickPlace.near(IntOffset(200, 450), room, 48).at(room, 48))
        assertEquals("above it", IntOffset(10, 50), QuickPlace.near(IntOffset(0, -90), room, 48).at(room, 48))
        assertEquals("below it", IntOffset(362, 802), QuickPlace.near(IntOffset(400, 2000), room, 48).at(room, 48))
    }

    @Test
    fun aKeyboardPushesItUpAndItsPlaceStays() {
        val low = QuickPlace(down = 1f)
        assertEquals(500 - 48, low.at(room, 48, floor = 500).y)
        assertEquals(802, low.at(room, 48).y)
        assertEquals("one above it stays", 50, QuickPlace(down = 0f).at(room, 48, floor = 500).y)
    }

    @Test
    fun itsPlaceAndTheListsAreKeptOnTheDevice() {
        val store = DevStore { prefs }
        store.keepQuick(QuickPlace(left = true, down = 0.25f))
        store.keepDeveloperAt(7 to 31)
        await { prefs.contains("at-offset") }
        val next = DevStore { prefs }
        next.load()
        await { next.state.value != null }
        assertEquals(QuickPlace(left = true, down = 0.25f), next.quick)
        assertEquals(7 to 31, next.developerAt)
    }

    private fun show() {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalDev provides dev) {
                    val stack by nav.stack.collectAsState()
                    DevQuick(ui, nav, stack.last(), ready = true) { then -> cardsAsked++; ui.card = null; then() }
                    EnsydoSheet(sheet, { sheet = false }) { Box(Modifier.fillMaxWidth().height(200.dp).testTag("inside")) }
                }
            }
        }
        rule.waitForIdle()
    }

    private fun button() = rule.onNodeWithTag("dev-quick")

    @Test
    fun offOrWithDeveloperHiddenItIsNotThere() {
        dev = DevState(shown = true)
        show()
        button().assertDoesNotExist()
        dev = on
        button().assertExists()
        dev = on.copy(shown = false)
        button().assertDoesNotExist()
    }

    @Test
    fun aTapOpensDeveloperAndTheNextGoesBack() {
        nav.start(Route.Today)
        show()
        button().assertContentDescriptionEquals("Open Developer").performClick()
        rule.waitForIdle()
        assertEquals(listOf(Route.Today, developer), nav.stack.value)
        button().assertContentDescriptionEquals("Back from Developer").performClick()
        rule.waitForIdle()
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
        assertNull(ui.card)
    }

    @Test
    fun anOpenCardClosesAsOnBackAndIsThereAgain() {
        val task = TaskRow("t1", "Water the plants", done = false, listId = "l")
        ui.card = CardRequest(task, CardOrigin.None)
        show()
        button().performClick()
        rule.waitForIdle()
        assertEquals(1, cardsAsked)
        assertNull(ui.card)
        assertEquals(developer, nav.current)
        button().performClick()
        rule.waitForIdle()
        assertEquals(task, ui.card?.task)
    }

    @Test
    fun anOpenSheetCloses() {
        sheet = true
        show()
        rule.onNodeWithTag("inside").assertExists()
        button().performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("inside").assertDoesNotExist()
        assertEquals(developer, nav.current)
        // One opened later isn't asked again.
        sheet = true
        rule.waitForIdle()
        rule.onNodeWithTag("inside").assertExists()
    }

    /** The app's windows, the lowest first. */
    private fun windows() = WindowInspector.getGlobalWindowViews().filter { it.isAttachedToWindow }

    private fun View.isQuick() = (layoutParams as WindowManager.LayoutParams).title == "Developer quick access"

    @Test
    fun aSheetOpenedLaterIsUnderIt() {
        show()
        sheet = true
        rule.waitForIdle()
        // (Robolectric doesn't tell a window that it lost the focus, as Android does then.)
        rule.runOnUiThread {
            val app = windows().first { !it.isQuick() }.viewTreeObserver
            ViewTreeObserver::class.java.getDeclaredMethod("dispatchOnWindowFocusChange", Boolean::class.javaPrimitiveType).apply { isAccessible = true }.invoke(app, false)
        }
        rule.waitForIdle()
        assertEquals("the app, the sheet and the button", 3, windows().size)
        assertTrue(windows().last().isQuick())
        rule.onNodeWithTag("inside").assertExists()
        button().performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("inside").assertDoesNotExist()
        assertEquals(developer, nav.current)
    }

    @Test
    fun switchedOffItsWindowGoes() {
        show()
        assertEquals(2, windows().size)
        dev = DevState(shown = true)
        rule.waitForIdle()
        assertTrue(WindowInspector.getGlobalWindowViews().none { it.isQuick() })
    }

    @Test
    fun talkBackMovesIt() {
        show()
        val store = DevStore.of(ApplicationProvider.getApplicationContext())
        val before = store.quick
        val move = { name: String ->
            rule.runOnUiThread { button().fetchSemanticsNode().config[SemanticsActions.CustomActions].single { it.label == name }.action() }
            rule.waitForIdle()
        }
        move(if (before.left) "Move to the right" else "Move to the left")
        assertEquals(!before.left, store.quick.left)
        move("Move up")
        assertTrue(store.quick.down < before.down)
    }

    @Test
    fun developersListOpensWhereItWasLeft() {
        val store = DevStore { prefs }
        store.update { on }
        var open by mutableStateOf(true)
        lateinit var list: LazyListState
        rule.setContent {
            if (open) {
                list = rememberDeveloperList(store)
                LazyColumn(state = list) { items(60) { Box(Modifier.fillMaxWidth().height(80.dp)) } }
            }
        }
        rule.runOnIdle { runBlocking { list.scroll { scrollBy(1000f) } } }
        val left = rule.runOnIdle { list.firstVisibleItemIndex to list.firstVisibleItemScrollOffset }
        assertTrue(left.first > 0)
        open = false
        rule.waitForIdle()
        open = true
        rule.waitForIdle()
        assertEquals(left, list.firstVisibleItemIndex to list.firstVisibleItemScrollOffset)
    }
}
