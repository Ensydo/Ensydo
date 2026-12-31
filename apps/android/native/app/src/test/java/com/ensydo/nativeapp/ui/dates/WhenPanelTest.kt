package com.ensydo.nativeapp.ui.dates

import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.testing.setContentStillCaret
import com.ensydo.nativeapp.ui.CardOrigin
import com.ensydo.nativeapp.ui.CardRequest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.TaskCardOverlay
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A new task's When: its small part stands over the keyboard in the card's own window, so the title keeps the focus (cCs95fCa). */
// @feature:tasks.due-date
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class WhenPanelTest : NotesComposeTest() {
    private val panel = WhenPanel()
    private val sent = mutableListOf<WhenEdit>()
    private var more = 0
    private var tight = 0

    /** The words it left to the sheet. */
    private var left = ""
    private lateinit var view: View
    private var model by mutableStateOf(WhenModel.parse(JSONObject(emptyCard)))

    private fun keyboard(px: Int) {
        rule.runOnUiThread {
            ViewCompat.dispatchApplyWindowInsets(view, WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, px)).build())
        }
        rule.waitForIdle()
    }

    private fun show() {
        rule.setContentStillCaret {
            EnsydoTheme {
                view = LocalView.current
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    TaskCardOverlay(
                        req = CardRequest(null, CardOrigin.Plus(Offset(1000f, 2500f))),
                        listName = "Inbox",
                        inInbox = true,
                        rowRect = { null },
                        onSave = {},
                        onRename = { _, _ -> },
                        facts = CardFacts(),
                        onDone = {},
                        onCheckOff = {},
                        onUncheck = {},
                        dates = model,
                        whenPanel = panel,
                        backOff = panel.open,
                        onWhen = { panel.show() },
                    )
                    WhenPanelLayer(panel, room = null, model, onEdit = { sent += it }, read = { if (it == "some") WhenReading.parse(SOMEDAY) else null }, onMore = { more++; left = it }, onTight = { tight++; left = it })
                }
            }
        }
        rule.waitForIdle()
        keyboard(KEYBOARD)
        rule.onNodeWithTag("new-task-input").assertIsFocused()
    }

    private fun open() {
        rule.onNodeWithTag("when-open").performClick()
        rule.waitForIdle()
        assertTrue(there())
    }

    private fun there() = rule.onAllNodes(hasTestTag("when-panel")).fetchSemanticsNodes().isNotEmpty()

    private fun bounds(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot

    @Test
    fun itStandsBetweenTheCardAndTheKeyboardAndTheTitleKeepsTheFocus() {
        show()
        val low = bounds("card-surface").bottom
        open()
        rule.onNodeWithTag("new-task-input").assertIsFocused()
        val p = bounds("when-panel")
        assertEquals("8 dp over the keyboard", WINDOW - KEYBOARD - 24f, p.bottom, 1f)
        assertEquals("the card 8 dp over it", p.top - 24f, bounds("card-surface").bottom, 1f)
        // A quick day sets and closes: the card's back on the keyboard, the title still focused.
        rule.onNodeWithTag("pick-tomorrow").performClick()
        rule.waitForIdle()
        assertEquals(listOf<WhenEdit>(WhenEdit.Quick("2015-12-18", false)), sent)
        assertFalse(there())
        rule.onNodeWithTag("new-task-input").assertIsFocused()
        assertEquals(low, bounds("card-surface").bottom, 1f)
        assertEquals(0, more)
    }

    @Test
    fun backAndATapBesideOnlyCloseIt() {
        show()
        open()
        androidx.test.espresso.Espresso.pressBack()
        rule.waitForIdle()
        assertFalse(there())
        rule.onNodeWithTag("new-task-input").assertIsFocused()
        open()
        rule.onRoot().performTouchInput { down(Offset(500f, 300f)); up() }
        rule.waitForIdle()
        assertFalse(there())
        rule.onNodeWithTag("new-task-input").assertIsFocused()
        assertEquals(emptyList<WhenEdit>(), sent)
    }

    // @feature:tasks.date-picker-type
    @Test
    fun aDateTypedInItGivesTheTitleItsFocusBack() {
        show()
        open()
        rule.onNodeWithTag("when-type").performClick()
        rule.onNodeWithTag("when-type").assertIsFocused()
        rule.onNodeWithTag("when-type").performTextInput("some")
        rule.waitForIdle()
        rule.onNodeWithTag("when-typed").performClick()
        rule.waitForIdle()
        assertEquals(listOf<WhenEdit>(WhenEdit.Typed("some")), sent)
        assertFalse(there())
        rule.onNodeWithTag("new-task-input").assertIsFocused()
    }

    /** Only the rest, a sheet, sends the keyboard away: once, before it comes. */
    @Test
    fun theRowOrADragUpOpensTheRestWithoutTheKeyboard() {
        show()
        open()
        rule.onNodeWithTag("when-more").performClick()
        rule.waitForIdle()
        assertEquals(1, more)
        assertFalse(there())
        rule.onNodeWithTag("new-task-input").assertIsNotFocused()
        rule.onNodeWithTag("new-task-input").performClick()
        open()
        rule.onNodeWithTag("when-page").performTouchInput { down(center); repeat(8) { moveBy(Offset(0f, -40f)) }; up() }
        rule.waitForIdle()
        assertEquals(2, more)
        rule.onNodeWithTag("new-task-input").assertIsNotFocused()
        // A date typed before isn't lost on the way.
        assertEquals(emptyList<WhenEdit>(), sent)
        rule.onNodeWithTag("new-task-input").performClick()
        open()
        rule.onNodeWithTag("when-type").performTextInput("some")
        rule.waitForIdle()
        rule.onNodeWithTag("when-more").performClick()
        rule.waitForIdle()
        assertEquals(3, more)
        assertEquals(listOf<WhenEdit>(WhenEdit.Typed("some")), sent)
        assertEquals("", left)
        // Nor are words that aren't one: the sheet has them.
        rule.onNodeWithTag("new-task-input").performClick()
        open()
        rule.onNodeWithTag("when-type").performTextInput("asdf")
        rule.waitForIdle()
        rule.onNodeWithTag("when-more").performClick()
        rule.waitForIdle()
        assertEquals(1, sent.size)
        assertEquals("asdf", left)
    }

    // @feature:tasks.date-picker-type
    @Test
    fun aTapBesideSetsADateThatsTypedAndBackDoesNot() {
        show()
        open()
        rule.onNodeWithTag("when-type").performTextInput("some")
        rule.waitForIdle()
        androidx.test.espresso.Espresso.pressBack()
        rule.waitForIdle()
        assertFalse(there())
        assertEquals(emptyList<WhenEdit>(), sent)
        open()
        rule.onNodeWithTag("when-type").performTextInput("some")
        rule.waitForIdle()
        rule.onRoot().performTouchInput { down(Offset(500f, 300f)); up() }
        rule.waitForIdle()
        assertFalse(there())
        assertEquals(listOf<WhenEdit>(WhenEdit.Typed("some")), sent)
    }

    @Test
    fun aDragDownClosesIt() {
        show()
        open()
        rule.onNodeWithTag("when-page").performTouchInput { down(center); repeat(10) { moveBy(Offset(0f, 60f)) }; up() }
        rule.waitForIdle()
        assertFalse(there())
        assertEquals(0, more)
        rule.onNodeWithTag("new-task-input").assertIsFocused()
    }

    @Test
    fun itOnlyComesWhereTheCardStillFits() {
        show()
        assertTrue(panel.fits(3f, 1f))
        assertFalse("large text", panel.fits(3f, 2f))
        keyboard(1700)
        assertFalse("a low window", panel.fits(3f, 1f))
    }

    /** Turned or split while it's open: what's left over the keyboard is too low for it. */
    @Test
    fun itGivesWayToTheSheetWhenItNoLongerFits() {
        show()
        open()
        keyboard(1000)
        assertTrue("a taller keyboard it still fits over", there())
        rule.onNodeWithTag("when-type").performTextInput("some")
        rule.waitForIdle()
        keyboard(2200)
        assertFalse(there())
        assertEquals(1, tight)
        assertEquals("some", left)
        assertEquals(0, more)
        rule.onNodeWithTag("new-task-input").assertIsNotFocused()
        // It isn't held against it the next time.
        keyboard(KEYBOARD)
        rule.onNodeWithTag("new-task-input").performClick()
        open()
        assertEquals(1, tight)
    }

    private fun capture(name: String) {
        show()
        rule.onNodeWithTag("new-task-input").performTextInput("Water the plants")
        open()
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }

    @Test
    fun light() = capture("when-panel-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("when-panel-dark")

    private companion object {
        const val WINDOW = 915 * 3f
        const val KEYBOARD = 900
        const val SOMEDAY = """{"someday":true,"start":null,"evening":false,"repeat":null,"deadline":null,"left":null}"""
    }

    @Test
    fun openedAgainAsItGoesItsFieldIsEmpty() {
        show()
        open()
        rule.onNodeWithTag("when-type").performTextInput("some")
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread { panel.close() }
        rule.mainClock.advanceTimeBy(64)
        assertTrue("still going", there())
        rule.runOnUiThread { panel.show() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.onNodeWithTag("when-panel-beside").performTouchInput { down(Offset(10f, 10f)); up() }
        rule.waitForIdle()
        assertEquals(emptyList<WhenEdit>(), sent)
    }

    /** The back gesture's finger goes down beside the panel before the system takes it away. */
    @Test
    fun theBackGestureFromTheEdgeDropsIt() {
        show()
        open()
        rule.onNodeWithTag("when-type").performTextInput("some")
        rule.waitForIdle()
        rule.onRoot().performTouchInput { down(Offset(5f, 300f)); moveBy(Offset(60f, 0f)); cancel() }
        rule.waitForIdle()
        assertTrue("back closes it, not the finger", there())
        androidx.test.espresso.Espresso.pressBack()
        rule.waitForIdle()
        assertFalse(there())
        assertEquals(emptyList<WhenEdit>(), sent)
    }

    @Test
    fun aTapOnItAsItGoesDoesNothing() {
        show()
        open()
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread { panel.close() }
        rule.mainClock.advanceTimeBy(48)
        assertTrue("still going", there())
        rule.onNodeWithTag("pick-tomorrow").performTouchInput { down(center); up() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(emptyList<WhenEdit>(), sent)
    }
}
