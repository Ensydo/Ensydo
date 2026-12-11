package com.ensydo.wear

import java.time.LocalDate
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class RepoTest : WearTest() {

    @Test
    fun beforeThePhoneSentAnythingTheWatchIsEmpty() {
        val s = Repo.state.value
        assertTrue(s.empty)
        assertFalse(s.view.ready)
    }

    @Test
    fun aViewFromThePhoneIsShownAndKept() {
        Repo.onView(c, view(today = listOf(task("a", "Standup", "2030-01-10")), upcoming = listOf(task("b", "Dentist", "2030-01-12", "2030-01-12"))))
        assertEquals(1, changes)
        // As after a restart of the watch app: read back from storage.
        val s = Repo.load(c)
        assertFalse(s.empty)
        assertTrue(s.view.ready)
        assertEquals(listOf("Standup"), s.today.map { it.title })
        assertEquals("2030-01-12", s.upcoming.single().date)
        assertEquals(listOf("Inbox", "Home › Groceries"), s.view.lists.map { it.name })
    }

    @Test
    fun anUnreadableViewIsIgnored() {
        Repo.onView(c, view(today = listOf(task("a", "A"))))
        Repo.onView(c, "{oops")
        assertEquals(listOf("A"), Repo.state.value.today.map { it.title })
    }

    @Test
    fun aTickLeavesTodayAndUpcomingAtOnceAndGoesToThePhoneAfterTheUndoWindow() {
        Repo.onView(c, view(today = listOf(task("a", "A", "2030-01-10"), task("b", "B")), upcoming = listOf(task("u", "U", "2030-01-12", "2030-01-12"))))
        Repo.tick(c, Repo.state.value.today.first())
        Repo.tick(c, Repo.state.value.upcoming.first())
        var s = Repo.state.value
        assertEquals(listOf("b"), s.today.map { it.id })
        assertEquals(emptyList<String>(), s.upcoming.map { it.id })
        // Still undoable: nothing for the phone yet.
        assertEquals("u", s.undo?.id)
        assertEquals(0, s.waiting)
        assertEquals(0, sends)
        elapse(Repo.UNDO_MS)
        s = Repo.state.value
        assertNull(s.undo)
        assertEquals(2, s.waiting)
        assertEquals(1, sends)
        val out = Outbox.all(c)
        assertEquals(listOf(Outbox.PATH_DONE, Outbox.PATH_DONE), out.map { it.path })
        assertEquals("a", out[0].body.getString("id"))
        assertEquals("2030-01-10", out[0].body.getString("occ"))
        assertEquals(listOf("b"), s.today.map { it.id })
        // The phone took the first: still hidden until the phone's next view leaves it out.
        Repo.sent(c, setOf(out[0].qid))
        assertEquals(1, Repo.state.value.waiting)
        assertEquals(listOf("b"), Repo.state.value.today.map { it.id })
        // The phone's next view: what it leaves out is gone, what it still has shows again.
        Repo.onView(c, view(today = listOf(task("a", "A", "2030-01-10"), task("b", "B"))))
        assertEquals(listOf("a", "b"), Repo.state.value.today.map { it.id })
    }

    @Test
    fun undoBringsTheNewestTickBackAndNothingGoesToThePhone() {
        Repo.onView(c, view(today = listOf(task("a", "A"), task("b", "B"), task("c", "C"))))
        Repo.tick(c, Repo.state.value.today[0])
        elapse(1000)
        Repo.tick(c, Repo.state.value.today[0])
        assertEquals(listOf("c"), Repo.state.value.today.map { it.id })
        assertEquals("b", Repo.undo(c)?.id)
        // Back where it was, and Undo now offers the one before.
        assertEquals(listOf("b", "c"), Repo.state.value.today.map { it.id })
        assertEquals("a", Repo.state.value.undo?.id)
        // Each tick has its own window: a's ends 6 s after it was ticked.
        elapse(Repo.UNDO_MS - 1000)
        assertEquals(listOf("a"), Outbox.all(c).map { it.body.getString("id") })
        elapse(Repo.UNDO_MS)
        assertEquals(1, Outbox.all(c).size)
        assertNull(Repo.state.value.undo)
        assertNull(Repo.undo(c))
        assertEquals(listOf("b", "c"), Repo.state.value.today.map { it.id })
    }

    @Test
    fun leavingTheAppSendsTheTicksAtOnce() {
        Repo.onView(c, view(today = listOf(task("a", "A"), task("b", "B"))))
        Repo.tick(c, Repo.state.value.today[0])
        Repo.settle(c, all = true)
        assertEquals(listOf("a"), Outbox.all(c).map { it.body.getString("id") })
        assertNull(Repo.state.value.undo)
        assertEquals(listOf("b"), Repo.state.value.today.map { it.id })
        // Its window ending later changes nothing.
        elapse(Repo.UNDO_MS)
        assertEquals(1, Outbox.all(c).size)
    }

    @Test
    fun aTickAsTheAppIsLeftGoesStraightToThePhone() {
        Repo.onView(c, view(today = listOf(task("a", "A"), task("b", "B"))))
        Repo.tick(c, Repo.state.value.today[0])
        // Left during the row's moment: onStop came first, then the tick.
        Repo.shown(c, false)
        assertEquals(listOf("a"), Outbox.all(c).map { it.body.getString("id") })
        Repo.tick(c, Repo.state.value.today.single())
        assertEquals(listOf("a", "b"), Outbox.all(c).map { it.body.getString("id") })
        assertNull(Repo.state.value.undo)
        assertEquals(2, sends)
        Repo.shown(c, true)
        assertEquals(2, Outbox.all(c).size)
    }

    @Test
    fun aTaskTickedTwiceInItsWindowCountsOnce() {
        Repo.onView(c, view(today = listOf(task("a", "A"))))
        val a = Repo.state.value.today.single()
        Repo.tick(c, a)
        Repo.tick(c, a)
        elapse(Repo.UNDO_MS)
        assertEquals(1, Outbox.all(c).size)
    }

    @Test
    fun aTickIsForThatOccurrenceOnly() {
        // A repeating task: its next occurrence (another occ) shows again once the phone sends it.
        Repo.onView(c, view(today = listOf(task("a", "Pill", "2030-01-10"))))
        Repo.tick(c, Repo.state.value.today.single())
        Repo.onView(c, view(today = listOf(task("a", "Pill", "2030-01-11"))))
        assertEquals(listOf("2030-01-11"), Repo.state.value.today.map { it.occ })
    }

    @Test
    fun aCaptureGoesIntoTheOutboxForTheInbox() {
        Repo.onView(c, view())
        Repo.add(c, "  Milk  ", null)
        Repo.add(c, "Eggs", null)
        Repo.add(c, "   ", null)
        val out = Outbox.all(c)
        assertEquals(listOf("Milk", "Eggs"), out.map { it.body.getString("title") })
        // No list: the phone puts it in the Inbox (or where the title's "~list" says).
        assertFalse(out[0].body.has("list"))
        assertEquals(2, sends)
        assertEquals(2, Repo.state.value.waiting)
        // Each with its own ID, which the phone takes once.
        assertEquals(2, out.map { it.qid }.toSet().size)
    }

    @Test
    fun aTaskAddedOnTodayOrUpcomingCarriesThatDateAndTheInboxNone() {
        val today = LocalDate.of(2030, 1, 31)
        assertEquals("2030-01-31", Page.TODAY.start(today))
        assertEquals("2030-02-01", Page.UPCOMING.start(today))
        assertNull(Page.INBOX.start(today))
        // The dots' order: the app opens on the middle one, Today.
        assertEquals(listOf(Page.INBOX, Page.TODAY, Page.UPCOMING), Page.entries)
        Repo.onView(c, view())
        Repo.add(c, "Milk", null, Page.UPCOMING.start(today))
        Repo.add(c, "Eggs", null, Page.INBOX.start(today))
        val out = Outbox.all(c)
        assertEquals("2030-02-01", out[0].body.getString("start"))
        assertFalse(out[1].body.has("start"))
        // Both into the Inbox: no list.
        assertFalse(out[0].body.has("list"))
    }

    @Test
    fun theInboxPageShowsThePhonesInboxWithoutWhatWasTicked() {
        Repo.onView(c, view(inbox = listOf(task("i", "Idea", priority = 3), task("j", "Junk"))))
        assertEquals(listOf("Idea", "Junk"), Repo.state.value.inbox?.map { it.title })
        assertEquals(3, Repo.state.value.inbox?.first()?.priority)
        Repo.tick(c, Repo.state.value.inbox!!.last())
        assertEquals(listOf("i"), Repo.state.value.inbox?.map { it.id })
        // An older phone app sends no Inbox: none known (the page says to update it), the rest as before.
        Repo.onView(c, view(today = listOf(task("a", "A"))))
        assertNull(Repo.state.value.inbox)
        assertEquals(listOf("a"), Repo.state.value.today.map { it.id })
    }

    @Test
    fun aTasksDetailsComeFromThePhone() {
        val party = task("p", "Party").put("notes", "For six…")
            .put("checklist", JSONArray().put(JSONObject().put("text", "Call Luigi").put("done", false)).put(JSONObject().put("text", "Ask Anna").put("done", true)))
            .put("checklistCount", JSONObject().put("done", 1).put("total", 6))
        Repo.onView(c, view(today = listOf(party, task("q", "Plain"))))
        val (p, q) = Repo.state.value.today
        assertEquals("For six…", p.notes)
        assertEquals(listOf(PhoneView.Line("Call Luigi", false), PhoneView.Line("Ask Anna", true)), p.checklist)
        assertEquals(1, p.checklistDone)
        assertEquals(6, p.checklistTotal)
        // Without details (or from an older phone app): none.
        assertEquals("", q.notes)
        assertEquals(emptyList<PhoneView.Line>(), q.checklist)
        assertEquals(0, q.checklistTotal)
    }

    @Test
    fun theOutboxIsBoundedAndKeepsItsOrder() {
        repeat(Outbox.MAX + 20) { Outbox.add(c, "t$it", null) }
        val out = Outbox.all(c)
        assertEquals(Outbox.MAX, out.size)
        assertEquals("t20", out.first().body.getString("title"))
        assertEquals("t${Outbox.MAX + 19}", out.last().body.getString("title"))
    }

    @Test
    fun loggedOutOnThePhone() {
        Repo.onView(c, view(today = listOf(task("a", "A")), ready = false))
        val s = Repo.state.value
        assertFalse(s.empty)
        assertFalse(s.view.ready)
    }

    @Test
    fun upcomingDayHeadings() {
        val today = LocalDate.of(2030, 1, 10)
        assertEquals("Tomorrow", Days.label(c, "2030-01-11", today, Locale.ENGLISH))
        assertEquals("Sat 12", Days.label(c, "2030-01-12", today, Locale.US))
        assertEquals("Sa., 12.", Days.label(c, "2030-01-12", today, Locale.GERMAN))
        assertEquals("nonsense", Days.label(c, "nonsense", today, Locale.US))
    }
}
