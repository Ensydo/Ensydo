package com.ensydo.nativeapp.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performCustomAccessibilityActionWithLabel
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeUp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.updates.OthersCard
import com.ensydo.nativeapp.screens.updates.OwnCard
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The activity card (ActivityCardHost; the web's e2e activity and own-edits specs): others' news
 * says who did what and opens the task; several are one card that opens their list; the own card
 * comes as a capsule and opens into its lines; each goes by its time, its × or a swipe.
 */
@OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
class ActivityCardTest : NotesComposeTest() {
    private var others by mutableStateOf<OthersCard?>(null)
    private var own by mutableStateOf<OwnCard?>(null)
    private val opened = mutableListOf<Pair<String?, String?>>()
    private var othersGone = 0
    private var ownGone = 0
    private var below = 0

    private fun show() = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                Box(Modifier.fillMaxSize()) {
                    Box(Modifier.fillMaxSize().clickable { below++ }.testTag("below"))
                    ActivityCardHost(
                        others,
                        own,
                        othersGone = { othersGone++; others = null },
                        ownGone = { ownGone++; own = null },
                        open = { task, list -> opened += task to list },
                    )
                }
            }
        }
    }

    private fun lines() = rule.onAllNodes(hasTestTag("activity-line"), useUnmergedTree = true).fetchSemanticsNodes().size

    private fun tap(tag: String) = rule.onNode(hasTestTag(tag) and inSight).performClick()

    // @feature:updates.shared-notices
    @Test
    fun othersNewsSaysWhoAndOpensTheTask() {
        others = ActivityFixtures.comment
        show()
        rule.onNode(hasTestTag("activity-title") and inSight, useUnmergedTree = true).assertTextContains("Ana commented")
        rule.onNode(hasTestTag("activity-body") and inSight, useUnmergedTree = true).assertTextContains("“Plan the trip”: Booked the train, see you there")
        rule.onNode(hasTestTag("activity-list") and inSight, useUnmergedTree = true).assertTextContains("Trip")
        tap("activity-open")
        rule.waitForIdle()
        assertEquals(listOf<Pair<String?, String?>>("t-c1" to "l1"), opened)
        assertEquals(1, othersGone)
        assertEquals(0, count("activity-card"))
    }

    // @feature:updates.shared-notices
    @Test
    fun severalAreOneCardThatOpensTheirList() {
        others = ActivityFixtures.summed
        show()
        rule.onNode(hasTestTag("activity-title") and inSight, useUnmergedTree = true).assertTextContains("Ana completed 2 tasks")
        rule.onNode(hasTestTag("activity-list") and inSight, useUnmergedTree = true).assertTextContains("Trip")
        tap("activity-open")
        rule.waitForIdle()
        assertEquals(listOf<Pair<String?, String?>>(null to "l1"), opened)
    }

    // @feature:updates.shared-notices
    @Test
    fun itsCrossClosesIt() {
        others = ActivityFixtures.comment
        show()
        tap("activity-close")
        rule.waitForIdle()
        assertEquals(1, othersGone)
        assertEquals(emptyList<Pair<String?, String?>>(), opened)
    }

    // @feature:updates.shared-notices
    @Test
    fun itGoesOnItsOwn() {
        rule.mainClock.autoAdvance = false
        others = ActivityFixtures.comment
        show()
        rule.mainClock.advanceTimeBy(ACTIVITY_CARD_MS + 500)
        assertEquals(1, othersGone)
    }

    // @feature:updates.own-devices
    @Test
    fun theOwnCardComesAsACapsuleAndOpensIntoItsLines() {
        own = ActivityFixtures.own
        show()
        rule.onNode(hasTestTag("activity-title") and inSight, useUnmergedTree = true).assertTextContains("Chrome on Windows · 2 tasks")
        assertEquals(0, lines())
        tap("activity-capsule")
        rule.waitForIdle()
        assertEquals(2, lines())
        rule.onNode(hasTestTag("activity-line") and hasText("“Buy stamps” Completed", substring = true) and inSight, useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag("activity-line") and hasText("“Call Bo”", substring = true) and inSight, useUnmergedTree = true)
            .assertTextContains("Priority changed: No priority → High · Renamed: “Call” → “Call Bo”", substring = true)
        // Two tasks: their list.
        tap("activity-open")
        rule.waitForIdle()
        assertEquals(listOf<Pair<String?, String?>>(null to "l1"), opened)
        assertEquals(1, ownGone)
    }

    // @feature:updates.own-devices
    @Test
    fun theCapsuleIsSwipedAway() {
        own = ActivityFixtures.own
        show()
        rule.onNode(hasTestTag("activity-capsule") and inSight).performTouchInput { swipeUp(startY = bottom - 4f, endY = top - 200f, durationMillis = 120) }
        rule.waitForIdle()
        assertEquals(1, ownGone)
    }

    // @feature:updates.shared-notices @feature:updates.own-devices
    @Test
    fun othersNewsComesBeforeTheOwnCard() {
        others = ActivityFixtures.comment
        own = ActivityFixtures.own
        show()
        assertEquals(1, count("activity-card"))
        assertEquals(0, count("activity-capsule"))
        tap("activity-close")
        rule.waitForIdle()
        assertEquals(1, count("activity-capsule"))
    }

    private val card get() = rule.onNode(hasTestTag("activity-card") and inSight)

    /** (The paused clock doesn't run the main looper, which tells snapshots' observers.) */
    private fun later(ms: Long) {
        Snapshot.sendApplyNotifications()
        rule.mainClock.advanceTimeBy(ms)
    }

    // @feature:updates.card-swipe-away
    @Test
    fun aSwipeUpOrSidewaysTakesItAway() {
        others = ActivityFixtures.comment
        show()
        card.performTouchInput { swipeUp(startY = bottom - 4f, endY = top - 200f, durationMillis = 120) }
        rule.waitForIdle()
        assertEquals(1, othersGone)
        others = ActivityFixtures.summed
        rule.waitForIdle()
        card.performTouchInput { swipeLeft(startX = centerX + 100f, endX = left - 200f, durationMillis = 120) }
        rule.waitForIdle()
        assertEquals(2, othersGone)
        assertEquals(emptyList<Pair<String?, String?>>(), opened)
        assertEquals(0, below)
    }

    // @feature:updates.card-swipe-away
    @Test
    fun aFingerRestingOnItDoesntHoldItsTime() {
        rule.mainClock.autoAdvance = false
        others = ActivityFixtures.comment
        show()
        rule.mainClock.advanceTimeBy(100)
        card.performTouchInput { down(center) }
        later(ACTIVITY_CARD_MS + 500)
        assertEquals(1, othersGone)
    }

    // @feature:updates.card-swipe-away
    @Test
    fun aFingerSwipingItHoldsItsTimeThirtySecondsAtMost() {
        rule.mainClock.autoAdvance = false
        others = ActivityFixtures.comment
        show()
        rule.mainClock.advanceTimeBy(100)
        card.performTouchInput {
            down(center)
            moveBy(Offset(40f, 0f))
        }
        later(ACTIVITY_CARD_MS + 2000)
        assertEquals(0, othersGone)
        later(HOLD_MAX_MS)
        assertEquals(1, othersGone)
    }

    // @feature:updates.card-swipe-away
    @Test
    fun aTapOutsideClosesItAndDoesWhatItTaps() {
        others = ActivityFixtures.comment
        show()
        rule.onNode(hasTestTag("below")).performTouchInput { click(bottomCenter - Offset(0f, 20f)) }
        rule.waitForIdle()
        assertEquals(1, othersGone)
        assertEquals(1, below)
        // With no card there, a tap is only a tap.
        rule.onNode(hasTestTag("below")).performTouchInput { click(bottomCenter - Offset(0f, 20f)) }
        assertEquals(1, othersGone)
        assertEquals(2, below)
    }

    // @feature:updates.card-swipe-away
    @Test
    fun talkBackClosesItFromWhereItStops() {
        others = ActivityFixtures.comment
        show()
        rule.onNode(hasTestTag("activity-open") and inSight).performCustomAccessibilityActionWithLabel("Close")
        rule.waitForIdle()
        assertEquals(1, othersGone)
        own = ActivityFixtures.own
        rule.waitForIdle()
        rule.onNode(hasTestTag("activity-capsule") and inSight).performCustomAccessibilityActionWithLabel("Close")
        rule.waitForIdle()
        assertEquals(1, ownGone)
    }
}
