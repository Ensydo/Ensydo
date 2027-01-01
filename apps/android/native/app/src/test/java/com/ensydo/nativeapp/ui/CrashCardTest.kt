package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.TouchInjectionScope
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performCustomAccessibilityActionWithLabel
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.swipeUp
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The crash card (CrashCardHost): swiped away up or sideways, not by a short nudge; its time holds
 * while a finger is on it; TalkBack's Close action and its × let it go too (Ij4MOvRG).
 */
@OptIn(ExperimentalTestApi::class)
class CrashCardTest : NotesComposeTest() {
    private var crash by mutableStateOf<Long?>(1L)
    private var gone = 0

    private fun show() = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                Box(Modifier.fillMaxSize()) {
                    CrashCardHost(crash) {
                        gone++
                        crash = null
                    }
                }
            }
        }
    }

    private val card get() = rule.onNodeWithTag("crash-toast")

    // @feature:updates.card-swipe-away
    @Test
    fun aSwipeUpTakesItAway() {
        show()
        card.assertIsDisplayed()
        card.performTouchInput { swipeUp(startY = bottom - 4f, endY = top - 200f, durationMillis = 120) }
        rule.waitForIdle()
        assertEquals(1, gone)
        card.assertDoesNotExist()
    }

    // @feature:updates.card-swipe-away
    @Test
    fun aSwipeSidewaysTakesItAwayEitherWay() {
        show()
        card.performTouchInput { swipeRight(startX = centerX - 100f, endX = right + 200f, durationMillis = 120) }
        rule.waitForIdle()
        assertEquals(1, gone)
        crash = 2L
        rule.waitForIdle()
        card.performTouchInput { swipeLeft(startX = centerX + 100f, endX = left - 200f, durationMillis = 120) }
        rule.waitForIdle()
        assertEquals(2, gone)
    }

    // @feature:updates.card-swipe-away
    @Test
    fun aShortSlowNudgeLetsItGoBackHome() {
        show()
        card.performTouchInput {
            down(center)
            moveBy(Offset(40f, 0f))
            advanceEventTime(400)
            moveBy(Offset(1f, 0f))
            advanceEventTime(400)
            up()
        }
        rule.waitForIdle()
        assertEquals(0, gone)
        card.assertIsDisplayed()
    }

    /** The system takes the touch far into a swipe: no one let go of it, so it goes back home. */
    // @feature:updates.card-swipe-away
    @Test
    fun aCancelledSwipeLetsItGoBackHome() {
        show()
        // (From its left end, so that the finger stays on the screen.)
        fun swipeFar(end: TouchInjectionScope.() -> Unit) = card.performTouchInput {
            down(Offset(width * 0.1f, centerY))
            repeat(4) { moveBy(Offset(width / 6f, 0f)) }
            end()
        }
        swipeFar { cancel() }
        rule.waitForIdle()
        assertEquals(0, gone)
        card.assertIsDisplayed()
        // The same swipe let go takes it away.
        swipeFar { up() }
        rule.waitForIdle()
        assertEquals(1, gone)
    }

    // @feature:updates.card-swipe-away
    @Test
    fun itsTimeHoldsWhileAFingerIsOnIt() {
        rule.mainClock.autoAdvance = false
        show()
        rule.mainClock.advanceTimeBy(100)
        card.performTouchInput { down(center) }
        // (The paused clock doesn't run the main looper, which tells snapshots' observers.)
        Snapshot.sendApplyNotifications()
        rule.mainClock.advanceTimeBy(CRASH_CARD_MS + 2000)
        assertEquals(0, gone)
        card.performTouchInput { up() }
        Snapshot.sendApplyNotifications()
        rule.mainClock.advanceTimeBy(CRASH_CARD_MS + 500)
        assertEquals(1, gone)
    }

    // @feature:updates.card-swipe-away
    @Test
    fun withoutAHoldItGoesOnItsOwn() {
        rule.mainClock.autoAdvance = false
        show()
        rule.mainClock.advanceTimeBy(CRASH_CARD_MS + 500)
        assertEquals(1, gone)
    }

    // @feature:updates.card-swipe-away
    @Test
    fun talkBackClosesItWithACustomAction() {
        show()
        // (Found and run in one query.)
        card.performCustomAccessibilityActionWithLabel("Close")
        rule.waitForIdle()
        assertEquals(1, gone)
    }

    // @feature:updates.card-swipe-away
    @Test
    fun itsCrossClosesIt() {
        show()
        rule.onNodeWithTag("crash-close").performClick()
        rule.waitForIdle()
        assertEquals(1, gone)
    }
}
