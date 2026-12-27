package com.ensydo.nativeapp.ui

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performSemanticsAction
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** Back between the bar's places, and on the last page (7TLYPFDU), at fixed clock times. */
class LeaveGuardTest : NotesComposeTest() {
    private val nav = Nav(Route.Inbox)
    private val guard = LeaveGuard()
    private lateinit var activity: ComponentActivity

    private fun show(toast: UndoToast? = null) {
        rule.mainClock.autoAdvance = false
        rule.setContent {
            activity = LocalView.current.context as ComponentActivity
            val stack by nav.stack.collectAsState()
            EnsydoTheme {
                Box(Modifier.fillMaxSize()) {
                    LeaveBack(guard, stack.size == 1)
                    PageStack(stack, Chrome(), onBack = { nav.back() }) { _, _, _ -> Box(Modifier.fillMaxSize()) }
                    UndoHost(toast, {}, {}, above = { LeaveNote(guard) })
                }
            }
        }
        step(400)
    }

    private fun step(ms: Long = 16) {
        // (What was just pressed reaches Compose first.)
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        rule.mainClock.advanceTimeByFrame()
        rule.mainClock.advanceTimeBy(ms)
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        repeat(3) { rule.mainClock.advanceTimeByFrame() }
    }

    private fun back() = rule.runOnUiThread { activity.onBackPressedDispatcher.onBackPressed() }

    /** Whether the app takes the next back (else the system does, and closes it). */
    private fun taken(): Boolean = rule.runOnUiThread<Boolean> { activity.onBackPressedDispatcher.hasEnabledCallbacks() }
    private fun said(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().size

    // @feature:views.url-links
    // @feature:views.phone-bar
    @Test
    fun backGoesThroughThePlacesAndOnlyThenAsks() {
        show()
        rule.runOnUiThread { nav.pick(Route.Today, null); nav.pick(Route.Routines, null) }
        step(400)
        back(); step(600)
        assertEquals(Route.Today, nav.current)
        back(); step(600)
        assertEquals(Route.Inbox, nav.current)
        assertFalse(guard.asked)
        back(); step(200)
        assertEquals(1, said("Go back again to close Ensydo"))
        assertEquals(1, rule.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.LiveRegion), useUnmergedTree = true).fetchSemanticsNodes().size)
        // Right after it nothing happens: a run of swipes doesn't fall out of the app.
        assertTrue(taken())
        back(); step(16)
        assertTrue(taken())
        step(400)
        assertFalse(taken())
    }

    // @feature:views.url-links
    @Test
    fun theAskGoesAndTheNextBackAsksAgain() {
        show()
        back(); step(600)
        assertFalse(taken())
        step(2500)
        step(400)
        assertFalse(guard.asked)
        assertTrue(taken())
        assertEquals(0, said("Go back again to close Ensydo"))
        back(); step(600)
        assertFalse(taken())
        // Somewhere else opened meanwhile: back goes back from there.
        rule.runOnUiThread { nav.pick(Route.Today, null) }
        step(400)
        assertTrue(taken())
        back(); step(600)
        assertEquals(Route.Inbox, nav.current)
        assertTrue(taken())
    }

    // @feature:views.url-links
    @Test
    fun withTheNoteSwipedAwayBackAsksAgain() {
        show()
        back(); step(600)
        assertFalse(taken())
        rule.onNodeWithText("Go back again to close Ensydo").performSemanticsAction(SemanticsActions.Dismiss)
        step(400)
        assertFalse(guard.asked)
        assertTrue(taken())
    }

    // @feature:tasks.undo
    @Test
    @Config(qualifiers = "de")
    fun anUndoOnOfferStays() {
        show(UndoToast(undo = 1, kind = "trashed", count = 1))
        assertEquals(1, said("Rückgängig"))
        back(); step(300)
        assertEquals(1, said("Noch einmal zurück schließt Ensydo"))
        assertEquals(1, said("Rückgängig"))
        val note = rule.onNodeWithTag("leave-note", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val undo = rule.onNodeWithTag("undo-toast", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        assertTrue("$note above $undo", note.height > 0 && note.bottom <= undo.top)
    }
}
