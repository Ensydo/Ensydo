package com.ensydo.nativeapp.guide

import androidx.compose.ui.geometry.Rect
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The guide's rules without a screen: which bubble a step shows, and where it goes. */
@RunWith(RobolectricTestRunner::class)
class GuideTest {
    private val task = GuideTask("t1", "l1", null, dated = false, repeats = false)
    private fun at(beat: Beat) = GuideState("{}", beat, if (beat == Beat.Add) null else "t1")
    private fun keyOf(beat: Beat, f: GuideFacts) = guideBubble(at(beat), f)?.key

    // @feature:onboarding.guide
    @Test
    fun theFirstStepIsAtThePlus() {
        val f = GuideFacts(welcomed = false, inSight = setOf(Guide.PLUS))
        assertEquals(GuideText.Welcome, guideBubble(at(Beat.Add), f)?.text)
        assertEquals(GuideText.Add, guideBubble(at(Beat.Add), f.copy(welcomed = true))?.text)
        assertNull("a sheet is over it", guideBubble(at(Beat.Add), f.copy(covered = true)))
    }

    // @feature:onboarding.guide
    @Test
    fun typingOffersADateUntilItHasOne() {
        fun typed(text: String, kind: GuideDraft.Typed, paused: Boolean) =
            guideBubble(at(Beat.Add), GuideFacts(draft = GuideDraft(text.isBlank(), kind, paused)))!!
        val none = typed("", GuideDraft.Typed.Undated, false)
        assertEquals("add-typing", none.key)
        assertFalse(none.dates)
        assertFalse("not dimmed while typing", none.dims)
        assertTrue(typed("Call Anna", GuideDraft.Typed.Undated, false).dates)
        val done = typed("Call Anna tomorrow", GuideDraft.Typed.Dated, true)
        assertEquals("add-save", done.key)
        assertFalse(done.dates)
    }

    // @feature:onboarding.guide
    @Test
    fun aTaskOutOfSightIsSaidWhereItIs() {
        val f = GuideFacts(task = task, list = GuideTask.INBOX)
        assertEquals("open", keyOf(Beat.Open, f.copy(inSight = setOf(Guide.ROW))))
        assertNull("it may still be on its way", keyOf(Beat.Open, f))
        assertEquals("scrolled away", "open-away", keyOf(Beat.Open, f.copy(missing = Missing.Away)))
        val elsewhere = f.copy(list = null, missing = Missing.Away)
        assertEquals("open-where", keyOf(Beat.Open, elsewhere.copy(inSight = setOf(Guide.slot(GuideTask.INBOX)))))
        assertEquals("open-lost", keyOf(Beat.Open, elsewhere))
    }

    // @feature:onboarding.guide
    @Test
    fun theCardsButtonsArePointedAtInItsOwnCardOnly() {
        val f = GuideFacts(task = task, card = "t1", inSight = setOf(Guide.WHEN, Guide.MORE))
        assertEquals(GuideText.WhenUndated, guideBubble(at(Beat.When), f)?.text)
        assertEquals(GuideText.When, guideBubble(at(Beat.When), f.copy(task = task.copy(dated = true)))?.text)
        assertEquals("more", keyOf(Beat.More, f))
        assertNull(keyOf(Beat.More, f.copy(card = "t2")))
        assertEquals("closed too soon", "when-closed", keyOf(Beat.When, f.copy(card = null, inSight = setOf(Guide.ROW))))
    }

    // @feature:onboarding.guide
    @Test
    fun routinesAreOnTheBarOrInBrowse() {
        assertEquals(Guide.slot("habits"), guideBubble(at(Beat.Routines), GuideFacts(inSight = setOf(Guide.slot("habits"), Guide.BROWSE)))?.anchor)
        assertEquals("routines-closed", keyOf(Beat.Routines, GuideFacts(inSight = setOf(Guide.BROWSE))))
        assertEquals(Guide.ROUTINES, guideBubble(at(Beat.Routines), GuideFacts(browse = true, inSight = setOf(Guide.ROUTINES, Guide.BROWSE)))?.anchor)
    }

    // @feature:onboarding.guide
    @Test
    fun theBubbleKeepsToTheScreenAndClearOfTheUndoToast() {
        val screen = Rect(0f, 0f, 400f, 800f)
        val plus = placeGuide(Rect(330f, 650f, 390f, 710f), 270f, 90f, screen, 12f, 10f, below = false, toast = null)
        assertEquals(118f, plus.left)
        assertEquals(550f, plus.top)
        assertFalse(plus.under)
        assertTrue(plus.arrow!! + plus.left in 330f..390f)
        assertTrue("no room above", placeGuide(Rect(10f, 20f, 60f, 70f), 270f, 90f, screen, 12f, 10f, below = false, toast = null).under)
        val toast = Rect(12f, 600f, 388f, 650f)
        val clear = placeGuide(Rect(330f, 700f, 390f, 760f), 270f, 90f, screen, 12f, 10f, below = false, toast = toast)
        assertTrue("over the toast", clear.top + 90f <= toast.top)
        // The first row, under a 24 px status bar and the title: with the bar taken off the window, no room above (VGdZPQAR).
        val firstRow = placeGuide(Rect(16f, 120f, 384f, 168f), 270f, 90f, Rect(0f, 24f, 400f, 800f), 12f, 10f, below = false, toast = null)
        assertTrue("under the row", firstRow.under && firstRow.top >= 168f)
    }

    // @feature:onboarding.guide
    @Test
    fun theCoresScreenIsRead() {
        val m = GuideScreen.parse(JSONObject("""{"screen":"guide","begin":false,"over":false,"next":{"type":"added","id":"t1"},"task":{"id":"t1","listId":"l2","listName":"Home","dated":true,"repeats":false}}"""))!!
        assertEquals(GuideTask("t1", "l2", "Home", dated = true, repeats = false), m.task)
        assertEquals("l2", m.task?.place)
        assertEquals("added", m.next?.getString("type"))
        assertNull(GuideScreen.parse(JSONObject("""{"screen":"start"}""")))
        assertNull(GuideState.parse(JSONObject("""{"beat":"later"}""")))
    }
}
