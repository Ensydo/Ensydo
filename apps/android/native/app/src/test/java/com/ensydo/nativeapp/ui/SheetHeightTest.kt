package com.ensydo.nativeapp.ui

import android.os.Looper
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** A sheet whose content gets another height as it opens (the server's answer): it ends open, never as an unseen layer over the app (upLgZstE). */
@Config(qualifiers = "w412dp-h915dp-mdpi")
class SheetHeightTest : NotesComposeTest() {
    private var open by mutableStateOf(false)
    private var tall by mutableStateOf(500.dp)
    private var dismissed = 0

    private fun frames(n: Int) = repeat(n) {
        rule.mainClock.advanceTimeByFrame()
        // The sheet's window lays itself out from the main looper.
        shadowOf(Looper.getMainLooper()).idle()
    }

    /** With the clock stopped nothing else tells Compose of it. */
    private fun change(it: () -> Unit) = rule.runOnUiThread { it(); Snapshot.sendApplyNotifications() }

    /** Where the content ends and how much of it shows, or null: nowhere. */
    private fun rest() = rule.onAllNodesWithTag("inside").fetchSemanticsNodes().singleOrNull()?.boundsInRoot?.let { it.bottom.toInt() to it.height.toInt() }

    private fun opened(look: SheetLook?, to: Dp): List<String> {
        rule.setContent {
            EnsydoTheme {
                EnsydoSheet(open, { dismissed++; open = false }, look = look) { Box(Modifier.fillMaxWidth().height(tall).testTag("inside")) }
            }
        }
        rule.mainClock.autoAdvance = false
        val wrong = mutableListOf<String>()
        for (frame in 0..60) {
            change { tall = 500.dp; open = true }
            frames(frame)
            change { tall = to }
            frames(90)
            val was = rest()
            if (was != 915 to to.value.toInt()) wrong += "changed at frame $frame: $was"
            change { open = false }
            frames(90)
        }
        return wrong
    }

    // @feature:account.sign-up-invite-only
    @Test
    fun itEndsOpenWhenItGetsLower() = assertEquals(emptyList<String>(), opened(null, 250.dp))

    @Test
    fun itEndsOpenWhenItGetsHigher() = assertEquals(emptyList<String>(), opened(null, 700.dp))

    @Test
    fun theOneThatRidesDownEndsOpenToo() = assertEquals(emptyList<String>(), opened(SheetLook.entries.first(), 250.dp))

    @Test
    fun closedByHandItStaysGone() {
        rule.setContent {
            EnsydoTheme {
                EnsydoSheet(open, { dismissed++; open = false }) { Box(Modifier.fillMaxWidth().height(tall).testTag("inside")) }
            }
        }
        change { open = true }
        rule.waitForIdle()
        assertEquals(915 to 500, rest())
        rule.onNodeWithTag("inside").performTouchInput { swipeDown() }
        rule.waitForIdle()
        assertEquals(1, dismissed)
        assertEquals(null, rest())
    }

    /** One whose owner leaves it up when it's swiped away (it's busy) comes back, instead of staying as an unseen layer. */
    @Test
    fun leftUpByItsOwnerItComesBack() {
        rule.setContent {
            EnsydoTheme {
                EnsydoSheet(open, { dismissed++ }) { Box(Modifier.fillMaxWidth().height(tall).testTag("inside")) }
            }
        }
        change { open = true }
        rule.waitForIdle()
        rule.onNodeWithTag("inside").performTouchInput { swipeDown() }
        rule.waitForIdle()
        assertEquals(1, dismissed)
        assertEquals(915 to 500, rest())
    }
}
