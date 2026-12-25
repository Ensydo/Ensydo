package com.ensydo.nativeapp.ui

import androidx.activity.BackEventCompat
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A sheet under the styles of the back gesture to try (PlCJoX50): it follows the finger, returns or goes. */
@Config(qualifiers = "w412dp-h915dp-mdpi")
class BackSheetTest : NotesComposeTest() {
    private var open by mutableStateOf(true)
    private var busy = false
    private var dismissed = 0
    private lateinit var backs: OnBackPressedDispatcher

    private fun show(style: String?, look: SheetLook? = null, reduced: Boolean = false) {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalDev provides DevState().with(DevSwitches.BackSheets, style), LocalMotion provides Motion(reduced)) {
                    EnsydoSheet(open, { dismissed++; if (!busy) open = false }, look = look) {
                        backs = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
                        Box(Modifier.fillMaxWidth().height(300.dp).testTag("inside"))
                    }
                }
            }
        }
        rule.waitForIdle()
    }

    private fun drawn() = rule.onNodeWithTag("inside").fetchSemanticsNode().boundsInRoot
    private fun event(progress: Float, edge: Int) = BackEventCompat(0f, 100f, progress, edge)
    private fun pull(progress: Float, edge: Int = BackEventCompat.EDGE_LEFT) {
        rule.runOnUiThread { backs.dispatchOnBackStarted(event(0f, edge)) }
        rule.waitForIdle()
        rule.runOnUiThread { backs.dispatchOnBackProgressed(event(progress, edge)) }
        rule.waitForIdle()
    }

    // @feature:tasks.open-details
    @Test
    fun itGoesDownWithTheFingerAndComesBack() {
        show("A")
        val rest = drawn()
        assertEquals("where Material puts it", 915f, rest.bottom, 1f)
        pull(0.3f)
        val half = drawn()
        assertTrue("down: ${half.top} from ${rest.top}", half.top > rest.top + 40f)
        rule.runOnUiThread { backs.dispatchOnBackProgressed(event(0.6f, BackEventCompat.EDGE_LEFT)) }
        rule.waitForIdle()
        assertTrue(drawn().top > half.top + 40f)
        rule.runOnUiThread { backs.dispatchOnBackCancelled() }
        rule.waitForIdle()
        assertEquals(rest, drawn())
        assertEquals(0, dismissed)
    }

    @Test
    fun everyStyleMovesItAndLetGoItIsClosedOnce() {
        for (style in DevSwitches.BackSheets.options) for (look in listOf(null, SheetLook.entries.first())) {
            dismissed = 0
            closes(style, look)
        }
    }

    private var case by mutableStateOf<Pair<String, SheetLook?>?>(null)
    private var set = false

    private fun closes(style: String, look: SheetLook?) {
        if (!set) {
            set = true
            rule.setContent {
                case?.let { (s, l) ->
                    androidx.compose.runtime.key(s, l) {
                        EnsydoTheme {
                            CompositionLocalProvider(LocalDev provides DevState().with(DevSwitches.BackSheets, s)) {
                                EnsydoSheet(open, { dismissed++; open = false }, look = l) {
                                    backs = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
                                    Box(Modifier.fillMaxWidth().height(300.dp).testTag("inside"))
                                }
                            }
                        }
                    }
                }
            }
        }
        rule.runOnUiThread {
            open = true
            case = style to look
            Snapshot.sendApplyNotifications()
        }
        rule.waitForIdle()
        val rest = drawn()
        pull(0.4f, BackEventCompat.EDGE_RIGHT)
        val held = drawn()
        when (style) {
            "A" -> assertTrue(held.top > rest.top)
            "B", "D" -> assertTrue(held.width < rest.width)
            "C" -> assertEquals(rest, held)
            "E" -> assertTrue("away from the right edge", held.right < rest.right)
        }
        rule.runOnUiThread { backs.onBackPressed() }
        rule.waitForIdle()
        assertEquals("$style $look", 1, dismissed)
        rule.onNodeWithTag("inside").assertDoesNotExist()
        // Opened again it stands where it was.
        rule.runOnUiThread { open = true; Snapshot.sendApplyNotifications() }
        rule.waitForIdle()
        assertEquals("$style $look", rest, drawn())
    }

    @Test
    fun oneThatStaysOpenComesBack() {
        busy = true
        show("D")
        val rest = drawn()
        pull(1f)
        rule.runOnUiThread { backs.onBackPressed() }
        rule.waitForIdle()
        assertEquals(1, dismissed)
        assertEquals(rest, drawn())
    }

    @Test
    fun aTapAboveItStillClosesIt() {
        show("A")
        rule.onAllNodes(isRoot()).onLast().performTouchInput {
            down(Offset(200f, 200f))
            up()
        }
        rule.waitForIdle()
        assertEquals(1, dismissed)
    }

    @Test
    fun withReducedMotionItOnlyCloses() {
        show("A", reduced = true)
        val rest = drawn()
        pull(1f)
        assertEquals(rest, drawn())
        rule.runOnUiThread { backs.onBackPressed() }
        rule.waitForIdle()
        assertEquals(1, dismissed)
    }

    @Test
    fun aSecondBackAsItLeavesAsksNoMore() {
        busy = true
        show("A")
        pull(0.3f)
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread { backs.onBackPressed() }
        repeat(3) { rule.mainClock.advanceTimeByFrame() }
        rule.runOnUiThread { backs.onBackPressed() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(1, dismissed)
    }
}
