package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.Motion
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The When picker opens small, with its quick days, and grows to everything (cCs95fCa). */
// @feature:tasks.due-date
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class WhenGrowTest : NotesComposeTest() {
    private val sent = mutableListOf<WhenEdit>()
    private var closed = 0

    private fun show(card: String = sampleCard, motion: Motion? = null) {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalMotion provides (motion ?: LocalMotion.current)) {
                    Column { WhenContent(WhenModel.parse(JSONObject(card)), WhenPage.Main, { sent += it }, { closed++ }, read = { null }) }
                }
            }
        }
        rule.waitForIdle()
    }

    private fun there(tag: String) = rule.onAllNodesWithTagCount(tag) > 0

    private fun assertSmall() {
        rule.waitForIdle()
        assertTrue("the row to the rest", there("when-more"))
        assertTrue("nothing of the rest", !there("tile-time") && !there("when-calendar"))
    }

    private fun assertFull() {
        rule.waitForIdle()
        assertTrue("the rest", there("tile-time") && there("when-calendar"))
        assertTrue("no row to it", !there("when-more"))
    }

    @Test
    fun itOpensSmallWithWhatIsSetElsewhere() {
        show(reminderCard)
        assertSmall()
        rule.onNodeWithTag("when-type").assertIsDisplayed()
        rule.onNodeWithTag("pick-today").assertIsDisplayed()
        rule.onNodeWithTag("when-more").assertTextContains("Reminders", substring = true)
    }

    @Test
    fun aQuickDayClosesItSmall() {
        show()
        rule.onNodeWithTag("pick-tomorrow").performClick()
        assertEquals(listOf<WhenEdit>(WhenEdit.Quick("2015-12-18", false)), sent)
        assertEquals(1, closed)
    }

    // @feature:tasks.clear-dates
    @Test
    fun noDateClosesItSmallAndIsntThereWithoutADate() {
        show()
        rule.onNodeWithTag("no-date").performClick()
        assertEquals(listOf<WhenEdit>(WhenEdit.NoStart), sent)
        assertEquals(1, closed)
    }

    // @feature:tasks.clear-dates
    @Test
    fun withoutADateThereIsNoneToTakeAway() {
        show(emptyCard)
        assertSmall()
        assertTrue(!there("no-date"))
    }

    @Test
    fun itsRowOpensTheRestAndADayOfTheCalendarStays() {
        show()
        rule.onNodeWithTag("when-more").performClick()
        assertFull()
        rule.onNodeWithTag("when-calendar-day-2015-12-22").performScrollTo().performClick()
        assertEquals(listOf<WhenEdit>(WhenEdit.Start("2015-12-22")), sent)
        assertEquals(0, closed)
        assertFull()
        // A quick day closes it from here too.
        rule.onNodeWithTag("pick-tomorrow").performScrollTo().performClick()
        assertEquals(1, closed)
    }

    @Test
    fun pulledUpItGrowsWithTheFingerAndPulledDownItsSmallAgain() {
        show()
        rule.onNodeWithTag("when-type").performClick()
        val before = rule.onNodeWithTag("when-page").getUnclippedBoundsInRoot()
        rule.onNodeWithTag("when-page").performTouchInput {
            down(center)
            repeat(6) { moveBy(androidx.compose.ui.geometry.Offset(0f, -40f)) }
        }
        rule.waitForIdle()
        // On the way both are there, and the quick days haven't moved.
        assertTrue(there("when-more") && there("tile-time"))
        assertEquals(before, rule.onNodeWithTag("when-page").getUnclippedBoundsInRoot())
        rule.onNodeWithTag("when-page").performTouchInput {
            repeat(20) { moveBy(androidx.compose.ui.geometry.Offset(0f, -40f)) }
            up()
        }
        assertFull()
        // The keyboard would lie over what came.
        rule.onNodeWithTag("when-type").assertIsNotFocused()
        rule.onNodeWithTag("when-page").performTouchInput {
            down(center)
            repeat(40) { moveBy(androidx.compose.ui.geometry.Offset(0f, 60f)) }
            up()
        }
        assertSmall()
        assertEquals(0, closed)
        assertEquals(emptyList<WhenEdit>(), sent)
    }

    @Test
    fun letGoAfterALittleItGoesBack() {
        show()
        rule.onNodeWithTag("when-page").performTouchInput {
            down(center)
            repeat(5) { moveBy(androidx.compose.ui.geometry.Offset(0f, -20f), delayMillis = 100) }
            advanceEventTime(500)
            up()
        }
        assertSmall()
    }

    @Test
    fun withReducedMotionItsThereAtOnce() {
        show(motion = Motion(reduced = true))
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("when-more").performClick()
        repeat(3) { rule.mainClock.advanceTimeByFrame() }
        assertTrue(there("tile-time") && !there("when-more"))
    }

    private fun androidx.compose.ui.test.junit4.ComposeTestRule.onAllNodesWithTagCount(tag: String) =
        onAllNodes(androidx.compose.ui.test.hasTestTag(tag)).fetchSemanticsNodes().size
}
