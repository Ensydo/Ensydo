package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pinch
import androidx.compose.ui.test.swipe
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** Swiping a viewed picture or PDF up or down closes the viewer, as on the web's phone layout. */
// @feature:attachments.viewer-swipe-close
@Config(qualifiers = "w412dp-h892dp-xxhdpi")
class ViewerSwipeTest : NotesComposeTest() {
    private var closed = 0

    private fun picture(animations: AnimationsChoice = AnimationsChoice.Off) = rule.setContent {
        EnsydoTheme(Appearance(animations = animations)) {
            val b = Bitmap.createBitmap(400, 300, Bitmap.Config.ARGB_8888).apply { eraseColor(0xFF7FB8E6.toInt()) }
            ImageViewerContent("Holiday.jpg", Loaded.Ok(b.asImageBitmap()), onClose = { closed++ })
        }
    }

    @Composable
    private fun Page(i: Int) = Box(Modifier.fillMaxWidth().height(500.dp).background(if (i % 2 == 0) Color.White else Color.LightGray).testTag("page-$i"))

    private fun pdf(pages: Int = 4) = rule.setContent {
        EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
            PdfViewerContent("Lease.pdf", Loaded.Ok(pages), onClose = { closed++ }) { i, _ -> Page(i) }
        }
    }

    private val image get() = rule.onNodeWithTag("viewer-image", useUnmergedTree = true)
    private val pages get() = rule.onNodeWithTag("viewer-pdf", useUnmergedTree = true)
    private val firstPage get() = rule.onNodeWithTag("page-0", useUnmergedTree = true)
    private fun SemanticsNodeInteraction.top() = fetchSemanticsNode().boundsInRoot.top

    /** The viewer's frame, which stays put: touches go in in the screen's terms while what's shown moves. */
    private val frame get() = rule.onNodeWithTag("attachment-viewer")

    /** Pulls slowly by [dy] px in steps, holds still, and lets go only if [letGo]. */
    private fun SemanticsNodeInteraction.pullSlowly(dy: Float, letGo: Boolean = true) = performTouchInput {
        down(center)
        repeat(20) { moveBy(Offset(0f, dy / 20), delayMillis = 40) }
        advanceEventTime(300)
        if (letGo) up()
    }

    @Test
    fun aPictureSwipedDownCloses() {
        picture()
        frame.performTouchInput { swipe(center, center + Offset(0f, height * 0.45f), durationMillis = 200) }
        rule.waitForIdle()
        assertEquals(1, closed)
    }

    @Test
    fun aPictureSwipedUpCloses() {
        picture()
        frame.performTouchInput { swipe(center, center - Offset(0f, height * 0.45f), durationMillis = 200) }
        rule.waitForIdle()
        assertEquals(1, closed)
    }

    @Test
    fun aPictureFollowsTheFingerAndGoesBackBelowTheThreshold() {
        picture()
        val rest = image.top()
        frame.pullSlowly(100f, letGo = false)
        val pulled = image.top() - rest
        // It follows at 0.6 of the finger's way (less the touch slop before it starts).
        assertTrue("pulled $pulled", pulled > 30f && pulled <= 60f)
        frame.performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(0, closed)
        assertEquals(rest, image.top(), 0.5f)
    }

    @Test
    fun aPictureSpringsBackWithMotion() {
        picture(AnimationsChoice.Auto)
        val rest = image.top()
        frame.pullSlowly(100f)
        rule.mainClock.autoAdvance = false
        rule.mainClock.advanceTimeBy(48)
        assertTrue(image.top() > rest + 1f)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(0, closed)
        assertEquals(rest, image.top(), 0.5f)
    }

    @Test
    fun aSlowPullPastTheThresholdCloses() {
        picture()
        // 0.4 of a third of the screen is ~13 % of it; at 0.6 that's ~22 % of the finger's way.
        frame.pullSlowly(892 * 3f * 0.3f)
        rule.waitForIdle()
        assertEquals(1, closed)
    }

    @Test
    fun aZoomedPictureDoesNotClose() {
        picture()
        frame.performTouchInput { doubleClick(center) }
        rule.waitForIdle()
        frame.performTouchInput { swipe(center, center + Offset(0f, height * 0.45f), durationMillis = 200) }
        rule.waitForIdle()
        assertEquals(0, closed)
    }

    @Test
    fun aPinchDoesNotClose() {
        picture()
        frame.performTouchInput {
            pinch(center - Offset(50f, 0f), center + Offset(-200f, 600f), center + Offset(50f, 0f), center + Offset(200f, 600f), durationMillis = 300)
        }
        rule.waitForIdle()
        assertEquals(0, closed)
    }

    @Test
    fun aPdfSwipedDownFromItsTopCloses() {
        pdf()
        frame.performTouchInput { swipe(center, center + Offset(0f, height * 0.45f), durationMillis = 200) }
        rule.waitForIdle()
        assertEquals(1, closed)
    }

    @Test
    fun aPdfScrollsUpRatherThanClosingWhileItCan() {
        pdf()
        frame.performTouchInput { swipe(center, center - Offset(0f, height * 0.45f), durationMillis = 200) }
        rule.waitForIdle()
        assertEquals(0, closed)
        // Scrolled down: a pull down scrolls back first, and never closes in the same drag.
        frame.performTouchInput { swipe(center, center + Offset(0f, height * 0.2f), durationMillis = 200) }
        rule.waitForIdle()
        assertEquals(0, closed)
    }

    @Test
    fun aPdfShortPullGoesBack() {
        pdf()
        val rest = firstPage.top()
        frame.pullSlowly(150f, letGo = false)
        // It follows the finger (less the touch slop before the drag starts).
        assertTrue(firstPage.top() > rest + 80f)
        frame.performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(0, closed)
        assertEquals(rest, firstPage.top(), 0.5f)
    }

    @Test
    fun aPdfPulledAThirdOfTheWayCloses() {
        pdf()
        frame.pullSlowly(892 * 3f * 0.35f)
        rule.waitForIdle()
        assertEquals(1, closed)
    }

    @Test
    fun talkBackClosesWithTheCloseAction() {
        picture()
        rule.runOnIdle { image.fetchSemanticsNode().config[SemanticsActions.CustomActions].single { it.label == "Close" }.action() }
        assertEquals(1, closed)
    }

    @Test
    fun talkBackClosesAPdfWithTheCloseAction() {
        pdf()
        rule.runOnIdle { pages.fetchSemanticsNode().config[SemanticsActions.CustomActions].single { it.label == "Close" }.action() }
        assertEquals(1, closed)
    }

    @Test
    fun thePictureRulesArePhotoSwipes() {
        val h = 900f
        // Let go still: past 0.4 of a third of the screen (120 px) the way it's pulled.
        assertFalse(PictureSwipe.closes(110f, 0f, h))
        assertTrue(PictureSwipe.closes(130f, 0f, h))
        assertTrue(PictureSwipe.closes(-130f, 0f, h))
        // A flick carries it there; one back toward rest doesn't.
        assertTrue(PictureSwipe.closes(20f, 0.6f, h))
        assertFalse(PictureSwipe.closes(130f, -1f, h))
        assertFalse(PictureSwipe.closes(0f, 2f, h))
    }

    @Test
    fun aPictureHeldStillBeforeLettingGoGoesBack() {
        picture()
        val rest = image.top()
        // Quickly to just under the threshold (~357 px pulled at 0.6), then held for a second: no flick.
        frame.performTouchInput {
            down(center)
            repeat(20) { moveBy(Offset(0f, 30f), delayMillis = 16) }
            advanceEventTime(1000)
            up()
        }
        rule.waitForIdle()
        assertEquals(0, closed)
        assertEquals(rest, image.top(), 0.5f)
    }

    @Test
    fun aPictureZoomedOnItsWayBackDoesNotClose() {
        picture(AnimationsChoice.Auto)
        rule.waitForIdle()
        // Frames held: what's let go stays mid-way back while the next touches come.
        rule.mainClock.autoAdvance = false
        frame.performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, 25f), delayMillis = 40) }
            advanceEventTime(300)
            up()
        }
        frame.performTouchInput { pinch(center - Offset(20f, 0f), center - Offset(300f, 0f), center + Offset(20f, 0f), center + Offset(300f, 0f), durationMillis = 300) }
        frame.performTouchInput { swipe(center, center + Offset(0f, height * 0.45f), durationMillis = 200) }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(0, closed)
    }

    @Test
    fun aPictureTakenByTheSystemGoesBack() {
        picture()
        val rest = image.top()
        frame.performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, 80f), delayMillis = 16) }
            cancel()
        }
        rule.waitForIdle()
        assertEquals(0, closed)
        assertEquals(rest, image.top(), 0.5f)
    }

    @Test
    fun aPdfTakenByTheSystemGoesBack() {
        pdf()
        val rest = firstPage.top()
        frame.performTouchInput {
            down(center)
            repeat(20) { moveBy(Offset(0f, 892 * 3f * 0.4f / 20), delayMillis = 40) }
            advanceEventTime(300)
            cancel()
        }
        rule.waitForIdle()
        assertEquals(0, closed)
        assertEquals(rest, firstPage.top(), 0.5f)
    }

    @Test
    fun aPdfGrabbedOnItsWayBackScrollsPastRest() {
        rule.setContent {
            EnsydoTheme(Appearance(animations = AnimationsChoice.Auto)) {
                PdfViewerContent("Lease.pdf", Loaded.Ok(4), onClose = { closed++ }) { i, _ -> Page(i) }
            }
        }
        rule.waitForIdle()
        // (Where it is, unclipped: scrolled up, its bounds stop at the list's top.)
        fun at() = firstPage.fetchSemanticsNode().positionInRoot.y
        val rest = at()
        rule.mainClock.autoAdvance = false
        frame.pullSlowly(300f)
        // Taken again mid-way back and pushed up past rest: the pages scroll, the viewer stays.
        frame.performTouchInput { down(center) }
        // Grabbed: the way back stopped, frames may run again.
        rule.mainClock.autoAdvance = true
        frame.performTouchInput {
            repeat(20) { moveBy(Offset(0f, -60f), delayMillis = 40) }
            advanceEventTime(300)
            up()
        }
        rule.waitForIdle()
        assertEquals(0, closed)
        assertTrue("scrolled ${at() - rest}", at() < rest - 500f)
    }
}
