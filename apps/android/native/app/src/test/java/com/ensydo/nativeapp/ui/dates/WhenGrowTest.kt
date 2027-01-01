package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.Motion
import com.ensydo.nativeapp.ui.SheetNav
import kotlinx.coroutines.CompletableDeferred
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

    private fun show(card: String = sampleCard, motion: Motion? = null, first: WhenPage = WhenPage.Main, full: Boolean = false, nav: SheetNav? = null, read: suspend (String) -> WhenReading? = { null }) {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalMotion provides (motion ?: LocalMotion.current)) {
                    val m = WhenModel.parse(JSONObject(card))
                    Column {
                        if (nav == null) WhenContent(m, first, { sent += it }, { closed++ }, read = read, full = full) else whenPages(m, first, { sent += it }, read, full = full)(nav)
                    }
                }
            }
        }
        rule.waitForIdle()
    }

    private fun there(tag: String) = rule.onAllNodesWithTagCount(tag) > 0

    private fun assertSmall() {
        rule.waitForIdle()
        assertTrue("the row to the rest", there("when-more"))
        assertTrue("no Done, a quick day closes it", !there("when-done"))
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

    /** Another row tapped while the first one's page slides in adds none to it (XpzqG1dE). */
    // @feature:tasks.deadline
    @Test
    fun twoQuickTapsOpenOnePage() {
        show(full = true)
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("tile-deadline").performSemanticsAction(SemanticsActions.OnClick)
        rule.runOnUiThread { Snapshot.sendApplyNotifications() }
        rule.mainClock.advanceTimeBy(50)
        rule.onNodeWithTag("tile-repeat").performSemanticsAction(SemanticsActions.OnClick)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.onNodeWithTag("deadline-page").assertExists()
        rule.onNodeWithTag("page-back").performClick()
        rule.onNodeWithTag("tile-repeat").assertExists()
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
        // (Its title gives way to Done at the side only.)
        val now = rule.onNodeWithTag("when-page").getUnclippedBoundsInRoot()
        assertEquals(listOf(before.left, before.top, before.bottom), listOf(now.left, now.top, now.bottom))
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

    // @feature:tasks.due-date
    @Test
    fun doneClosesTheWholeOneAndSetsNothing() {
        show(full = true)
        assertFull()
        rule.onNodeWithTag("when-calendar-day-2015-12-22").performScrollTo().performClick()
        rule.onNodeWithTag("when-done").assertIsDisplayed().assertHasClickAction().performClick()
        assertEquals(listOf<WhenEdit>(WhenEdit.Start("2015-12-22")), sent)
        assertEquals(1, closed)
    }

    /** Back and Done aren't side by side: a page under When has only the arrow; one opened by itself, only Done. */
    @Test
    fun aPageUnderItHasOnlyTheWayBack() {
        show(full = true)
        rule.onNodeWithTag("tile-deadline").performScrollTo().performClick()
        rule.waitForIdle()
        assertTrue(there("deadline-page") && there("page-back"))
        assertTrue(!there("deadline-done") && !there("when-done"))
        rule.onNodeWithTag("page-back").performClick()
        rule.waitForIdle()
        assertTrue(there("when-done"))
        assertEquals(0, closed)
    }

    // @feature:tasks.deadline
    @Test
    fun theDeadlineOpenedByItselfHasDone() {
        show(first = WhenPage.Deadline)
        assertTrue(!there("page-back"))
        rule.onNodeWithTag("deadline-done").performClick()
        assertEquals(1, closed)
        assertEquals(emptyList<WhenEdit>(), sent)
    }

    /** In the ⋯ menu, back leads to the menu and Done closes it all. */
    @Test
    fun inAMenuDoneClosesTheMenuToo() {
        var back = 0
        show(full = true, nav = SheetNav({ back++ }, { back++ }, close = { closed++ }))
        rule.onNodeWithTag("when-done").performClick()
        assertEquals(0 to 1, back to closed)
    }

    // @feature:tasks.date-picker-type
    @Test
    fun doneSetsATypedDateOnceItsRead() {
        val reading = CompletableDeferred<WhenReading?>()
        show(full = true, read = { reading.await() })
        rule.onNodeWithTag("when-type").performTextInput("some")
        rule.onNodeWithTag("when-done").performClick()
        rule.waitForIdle()
        assertEquals("still being read", 0, closed)
        reading.complete(someday)
        rule.waitForIdle()
        assertEquals(listOf<WhenEdit>(WhenEdit.Typed("some")), sent)
        assertEquals(1, closed)
    }

    // @feature:tasks.date-picker-type
    @Test
    fun doneKeepsWordsThatAreNoDate() {
        show(full = true)
        rule.onNodeWithTag("when-type").performTextInput("asdf")
        rule.onNodeWithTag("when-done").performClick()
        rule.waitForIdle()
        assertEquals(0, closed)
        rule.onNodeWithTag("when-type").assertIsFocused().assertTextContains("asdf")
        rule.onNodeWithTag("when-typed-none").assertIsDisplayed()
        // Emptied, Done closes it.
        rule.onNodeWithTag("when-type").performTextReplacement("")
        rule.onNodeWithTag("when-done").performClick()
        assertEquals(emptyList<WhenEdit>(), sent)
        assertEquals(1, closed)
    }

    // @feature:tasks.date-picker-type
    @Test
    fun aTypedDateIsSetBeforeAnotherPageAndGivesWayToATappedDay() {
        show(full = true, read = { someday })
        rule.onNodeWithTag("when-type").performTextInput("some")
        rule.onNodeWithTag("tile-deadline").performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals(listOf<WhenEdit>(WhenEdit.Typed("some")), sent)
        rule.onNodeWithTag("page-back").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("when-type").performScrollTo().performTextInput("some")
        rule.onNodeWithTag("when-calendar-day-2015-12-22").performScrollTo().performClick()
        rule.onNodeWithTag("when-done").performClick()
        assertEquals(listOf(WhenEdit.Typed("some"), WhenEdit.Start("2015-12-22")), sent)
        assertEquals(1, closed)
    }

    private val someday = WhenReading.parse("""{"someday":true,"start":null,"evening":false,"repeat":null,"deadline":null,"left":null}""")

    private fun androidx.compose.ui.test.junit4.ComposeTestRule.onAllNodesWithTagCount(tag: String) =
        onAllNodes(androidx.compose.ui.test.hasTestTag(tag)).fetchSemanticsNodes().size
}
