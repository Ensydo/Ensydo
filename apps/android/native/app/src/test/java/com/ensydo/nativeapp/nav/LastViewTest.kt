package com.ensydo.nativeapp.nav

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The view shown last, in the web's words (`ensydo:view`): what a cold start opens again. */
class LastViewTest {
    // @feature:views.reopen-last
    @Test
    fun aSmartViewAListOrASavedFilterIsKeptInTheWebsWordsAndOpensAgain() {
        val views = listOf(
            Route.Today to "today",
            Route.Upcoming to "upcoming",
            Route.View(Route.ViewKind.Anytime) to "anytime",
            Route.View(Route.ViewKind.Someday) to "someday",
            Route.View(Route.ViewKind.Assigned) to "assigned",
            Route.View(Route.ViewKind.Notes) to "notes",
            Route.Routines to "habits",
            Route.Calendar to "calendar",
            Route.Reminders to "reminders",
            Route.Updates to "updates",
            Route.Completed to "completed",
            Route.Week to "week",
            Route.Trash to "trash",
            Route.Filter("f1") to "filter:f1",
            Route.List("garden") to "garden",
            Route.Area("home") to "area:home",
        )
        for ((route, code) in views) {
            assertEquals(code, LastView.code(route))
            assertEquals(route, LastView.route(code, inboxId = "inbox1"))
        }
    }

    // @feature:views.reopen-last
    @Test
    fun theInboxATagOrAWordItDoesntKnowOpenTheInbox() {
        assertEquals("", LastView.code(Route.Inbox))
        // The web keeps the Inbox as its list's id, or nothing.
        assertNull(LastView.route("inbox1", inboxId = "inbox1"))
        assertNull(LastView.route("", inboxId = "inbox1"))
        assertNull(LastView.route(null, inboxId = null))
        // A tag's view is never kept (tb3cyt05); one an older version kept opens the Inbox.
        assertNull(LastView.route("tag:home", inboxId = null))
        assertNull(LastView.route("start", inboxId = null))
        assertNull(LastView.route("somewhere:else", inboxId = null))
        assertNull(LastView.route("filter:", inboxId = null))
        // History's Won't do is Completed's tab here.
        assertEquals(Route.Completed, LastView.route("wontdo", inboxId = null))
    }

    // @feature:views.reopen-last
    @Test
    fun aPageThatIsntAViewLeavesTheLastOne() {
        assertNull(LastView.code(Route.Settings))
        assertNull(LastView.code(Route.SettingsPage("data")))
        assertNull(LastView.code(Route.Tag("home")))
        assertNull(LastView.code(Route.Card("t1")))
        // Over a view, a tag's page keeps that view (its name stays out of plain storage).
        assertEquals("today", LastView.code(listOf(Route.Today, Route.Tag("home")).shown()))
    }
}
