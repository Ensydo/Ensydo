package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import com.ensydo.nativeapp.AddEnds
import com.ensydo.nativeapp.addedFromJson
import com.ensydo.nativeapp.nav.Route
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Shift+Enter's next card, and where a task beside another is added from. */
@RunWith(RobolectricTestRunner::class)
class AddAgainTest {
    private val req = CardRequest(null, CardOrigin.None, section = "s1", beside = Beside("a", before = true))

    // Nothing sent (blank, locked, closing): no next card, at once, rather than waiting for an
    // add's end that won't come.
    // @feature:tasks.add-again
    @Test
    fun nothingSentMeansNoNextCard() = runBlocking {
        val ends = AddEnds()
        assertNull(nextCard(req, ends) { false })
        // The next add is matched to its own end still.
        val next = async(start = CoroutineStart.UNDISPATCHED) { nextCard(req, ends) { ends.sent(); true } }
        yield()
        ends.ended("b")
        val card = next.await()
        assertEquals(Beside("b", before = false), card?.beside)
        assertEquals("s1", card?.section)
    }

    // It stands where the one before it does, as large, with what was typed since that was sent.
    // @feature:tasks.add-again
    @Test
    fun theNextStandsWhereTheOneBeforeDid() = runBlocking {
        val ends = AddEnds()
        val req = CardRequest(null, CardOrigin.Plus(Offset(300f, 700f)))
        req.hand.full = { 480f }
        req.hand.late = { typedSince("Milk ", "Milk and b") }
        val next = async(start = CoroutineStart.UNDISPATCHED) { nextCard(req, ends) { ends.sent(); true } }
        yield()
        ends.ended("a")
        val card = next.await()!!
        assertTrue(card.still)
        assertEquals(480f, card.full, 0f)
        assertEquals(req.origin, card.origin)
        assertEquals("and b", card.text)
        assertEquals("", typedSince("Milk", "Mil"))
    }

    // The add failed: the card closes.
    // @feature:tasks.add-again
    @Test
    fun aFailedAddMeansNoNextCard() = runBlocking {
        val ends = AddEnds()
        val next = async(start = CoroutineStart.UNDISPATCHED) { nextCard(req, ends) { ends.sent(); true } }
        yield()
        ends.ended(null)
        assertNull(next.await())
    }

    // Beside a task of the list on screen: in its section (none: null), above or below it.
    // @feature:tasks.add-drag-plus
    @Test
    fun besideGoesInThePlace() {
        val from = addedFromJson(Route.Inbox, "l1", null, null, Beside("a", before = true))
        assertEquals("list", from.getString("from"))
        val place = from.getJSONObject("place")
        assertFalse(place.has("section") && !place.isNull("section"))
        assertEquals("a", place.getJSONObject("beside").getString("id"))
        assertEquals(true, place.getJSONObject("beside").getBoolean("before"))
        val board = addedFromJson(Route.Inbox, "l1", "s2", null, null).getJSONObject("place")
        assertEquals("s2", board.getString("section"))
        assertFalse(board.has("beside"))
        assertFalse(addedFromJson(Route.Inbox, "l1", null, null, null).has("place"))
        assertEquals("today", addedFromJson(Route.Today, null, null, null, Beside("a", false)).getString("from"))
        // In a group of a view: the view, the group as the core keys it, the task beside (`AddedFrom::Group`).
        val day = addedFromJson(Route.Upcoming, null, null, null, Beside("a", true, PlusGroup("day", date = "2026-12-17")))
        assertEquals("group", day.getString("from"))
        assertEquals("upcoming", day.getJSONObject("view").getString("from"))
        assertEquals("2026-12-17", day.getJSONObject("group").getString("date"))
        assertEquals("a", day.getJSONObject("beside").getString("id"))
        // In a day with no task yet (only calendar events): the group alone.
        assertFalse(addedFromJson(Route.Upcoming, null, null, null, Beside(null, false, PlusGroup("day", date = "2026-12-17"))).has("beside"))
        assertEquals("work", PlusGroup("list", listId = "work").json().getString("id"))
        assertEquals("area", addedFromJson(Route.Area("x"), null, null, null, null).getString("from"))
        // In its Pinned: pinned, in no section; not pinned elsewhere.
        val pinned = addedFromJson(Route.Inbox, "l1", null, null, null, pinned = true).getJSONObject("place")
        assertEquals(true, pinned.getBoolean("pinned"))
        assertTrue(pinned.isNull("section"))
        assertFalse(addedFromJson(Route.Inbox, "l1", "s2", null, null).getJSONObject("place").has("pinned"))
    }

    // Shift+Enter in Pinned: the next card is pinned too, right below the one added.
    // @feature:tasks.add-again
    @Test
    fun theNextAfterAPinnedOneIsPinned() = runBlocking {
        val ends = AddEnds()
        val next = async(start = CoroutineStart.UNDISPATCHED) { nextCard(CardRequest(null, CardOrigin.None, pinned = true), ends) { ends.sent(); true } }
        yield()
        ends.ended("t9")
        val card = next.await()
        assertEquals(true, card?.pinned)
        assertEquals(Beside("t9", before = false), card?.beside)
    }
}
