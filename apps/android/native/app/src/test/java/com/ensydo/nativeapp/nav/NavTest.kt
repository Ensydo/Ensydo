package com.ensydo.nativeapp.nav

import com.ensydo.nativeapp.ui.fullScreen
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NavTest {
    private val garden = Route.List("garden")
    private val shed = Route.List("shed")
    private val home = Route.Tag("home")

    private fun stack(vararg r: Route): List<Route> = r.toList()

    // @feature:views.phone-bar
    @Test
    fun aStartHasNothingToGoBackTo() {
        val nav = Nav()
        nav.go(garden)
        nav.go(Route.Card("t1"))
        nav.start(Route.Today)
        assertEquals(stack(Route.Today), nav.stack.value)
        assertFalse(nav.back())
        assertEquals(Route.Today, nav.current)
    }

    // @feature:updates.for-you
    @Test
    fun aToolsTabTakesThePlaceOfTheOneShownSoBackSkipsTheTabs() {
        val nav = Nav(Route.Today)
        nav.go(Route.Updates)
        nav.swap(Route.Reminders)
        nav.swap(Route.Updates)
        assertEquals(stack(Route.Today, Route.Updates), nav.stack.value)
        nav.swap(Route.Updates)
        assertEquals(stack(Route.Today, Route.Updates), nav.stack.value)
    }

    // @feature:views.url-links
    @Test
    fun backReturnsToTheViewsBeforeInTheirOrder() {
        val nav = Nav(Route.Today)
        nav.go(garden)
        nav.go(Route.Calendar)
        nav.go(Route.Card("t1"))
        nav.go(Route.Card("t1"))
        assertEquals(stack(Route.Today, garden, Route.Calendar, Route.Card("t1")), nav.stack.value)
        for (r in stack(Route.Calendar, garden, Route.Today)) {
            assertTrue(nav.back())
            assertEquals(r, nav.current)
        }
        assertFalse(nav.back())
    }

    @Test
    fun aViewOpenedAgainMovesUpWithoutThePagesThatWereOverIt() {
        val nav = Nav(Route.Today)
        nav.go(garden)
        nav.go(shed)
        nav.go(garden)
        assertEquals(stack(Route.Today, shed, garden), nav.stack.value)
        nav.go(Route.Settings)
        nav.go(Route.SettingsPage("account"))
        nav.go(shed)
        nav.go(Route.Settings)
        assertEquals(stack(Route.Today, garden, shed, Route.Settings), nav.stack.value)
        // A page over a view (a tag) moves alone.
        nav.go(home)
        nav.go(garden)
        nav.go(home)
        assertEquals(stack(Route.Today, shed, Route.Settings, garden, home), nav.stack.value)
    }

    @Test
    fun theChainEndsAfterSoManyViewsAndTheOldestGoesWithItsPages() {
        val nav = Nav(Route.Today)
        nav.go(home)
        val lists = (1..Nav.MAX_VIEWS).map { Route.List("l$it") }
        for (l in lists.dropLast(1)) nav.go(l)
        assertEquals(stack(Route.Today, home) + lists.dropLast(1), nav.stack.value)
        nav.go(lists.last())
        assertEquals(lists, nav.stack.value)
        // Pages don't count.
        nav.go(home)
        assertEquals(lists + home, nav.stack.value)
        // A link's views count as any others.
        nav.open(stack(Route.Settings, Route.SettingsPage("account")), fresh = false)
        assertEquals(lists.drop(1) + home + Route.Settings + Route.SettingsPage("account"), nav.stack.value)
    }

    // @feature:views.url-links
    @Test
    fun aLinkToAViewOnTheStackMovesItUp() {
        val nav = Nav(Route.Inbox)
        nav.go(garden)
        nav.go(shed)
        nav.open(listOf(garden), fresh = false)
        assertEquals(stack(Route.Inbox, shed, garden), nav.stack.value)
        nav.open(listOf(garden), fresh = false)
        assertEquals(stack(Route.Inbox, shed, garden), nav.stack.value)
    }

    @Test
    fun aDeletedViewLeavesTheStackAndTheInboxShowsWithoutAnother() {
        val nav = Nav(Route.Today)
        nav.go(garden)
        nav.go(shed)
        nav.leave(garden)
        assertEquals(stack(Route.Today, shed), nav.stack.value)
        nav.leave(shed)
        nav.leave(Route.Today)
        assertEquals(stack(Route.Inbox), nav.stack.value)
    }

    // @feature:lists.duplicate
    @Test
    fun undoneTheCopyGoesAndTheOriginalShowsAgain() {
        val nav = Nav(Route.Today)
        nav.go(garden)
        nav.go(shed)
        nav.returnTo(garden)
        assertEquals(stack(Route.Today, garden), nav.stack.value)
        nav.start(Route.Today)
        nav.returnTo(garden)
        assertEquals(stack(Route.Today, garden), nav.stack.value)
        // The Inbox's copy taken back: it's nowhere on the stack, whatever is under it.
        val inbox = Nav()
        inbox.go(shed)
        inbox.returnTo(listRoute("in", inboxId = "in"), gone = shed)
        assertEquals(stack(Route.Inbox), inbox.stack.value)
        val left = Nav(Route.Today)
        left.go(shed)
        left.returnTo(listRoute("garden", inboxId = "in"), gone = shed)
        assertEquals(stack(Route.Today, garden), left.stack.value)
    }

    // @feature:views.phone-bar
    @Test
    fun theViewShownIsTheTopmostOneOfItsOwn() {
        assertEquals(garden, stack(Route.Today, garden, home).shown())
        assertEquals(Route.Routines, stack(Route.Today, Route.Routines).shown())
        assertEquals(Route.Settings, stack(Route.Settings, Route.SettingsPage("account")).shown())
        assertEquals(home, stack(home).shown())
    }

    @Test
    fun everyRouteComesBackFromTheSavedState() {
        val all = listOf(
            Route.Inbox, Route.Today, Route.Upcoming, Route.Routines, Route.Calendar, Route.Reminders, Route.Updates, Route.Archive, Route.Trash, Route.Completed, Route.Week, Route.Drafts, Route.Activity,
            Route.Settings, Route.Licenses, Route.Calendars, Route.SettingsPage("account"), garden, Route.Area("a1"),
            Route.Tag("home:garden, back"), Route.View(Route.ViewKind.Someday), Route.Filter("f1"), Route.Card("t1"),
            Route.Groups, Route.Group("g1"),
        )
        assertEquals(all, RouteCode.stack(all.map(RouteCode::of)))
        // Another version's route is left out; nothing saved is the Inbox.
        assertNull(RouteCode.route("view:nope"))
        assertEquals(stack(garden), RouteCode.stack(listOf("route-nope", "list:garden", "tag:")))
        assertEquals(stack(Route.Inbox), RouteCode.stack(null))
    }

    // @feature:views.anytime
    // @feature:views.someday
    @Test
    fun anytimeAndSomedayArePlacesOfTheirOwnWithTheCoresViewKey() {
        assertEquals(Route.View(Route.ViewKind.Someday), stack(Route.Today, Route.View(Route.ViewKind.Someday)).shown())
        assertEquals("""{"screen":"view","view":{"kind":"anytime"}}""", Route.View(Route.ViewKind.Anytime).coreKey)
        assertEquals("route-someday", Route.View(Route.ViewKind.Someday).tag)
        // @feature:notes.view
        assertEquals("""{"screen":"notes"}""", Route.View(Route.ViewKind.Notes).coreKey)
        assertEquals(Route.View(Route.ViewKind.Notes), RouteCode.route(RouteCode.of(Route.View(Route.ViewKind.Notes))))
    }

    // 7TLYPFDU: Back, and something else before the page has slid off.
    // @feature:views.phone-bar
    @Test
    fun whatOpensWhileAPageLeavesOpensWithoutIt() {
        fun leaving(vararg on: Route): Nav = Nav(on.toList()).also { it.leaving() }
        assertEquals(stack(Route.Today, Route.Upcoming), leaving(Route.Today, garden).apply { go(Route.Upcoming) }.stack.value)
        assertEquals(stack(Route.Today), leaving(Route.Today, garden).apply { go(Route.Today) }.stack.value)
        assertEquals(stack(Route.Today, Route.Upcoming), leaving(Route.Today, garden).apply { open(stack(Route.Upcoming), fresh = false) }.stack.value)
        assertEquals("another tab takes its place", stack(Route.Today, Route.Updates), leaving(Route.Today, garden).apply { swap(Route.Updates) }.stack.value)
        // Once: neither the next view nor the page's end takes another one along.
        val nav = leaving(Route.Today, garden).apply { go(Route.Upcoming); left(); go(Route.Calendar) }
        assertEquals(stack(Route.Today, Route.Upcoming, Route.Calendar), nav.stack.value)
        // Its screen went first (a rotation), or it got to the end.
        assertEquals(stack(Route.Today), leaving(Route.Today, garden).apply { left(); left() }.stack.value)
        assertEquals(stack(Route.Today), leaving(Route.Today, garden).apply { back(); left() }.stack.value)
    }

    /** The bar stays under every page of Settings, Calendars and Groups too (VlLMJCWB); a task's card covers it. */
    // @feature:settings.sections-nav
    @Test
    fun settingsPagesKeepTheBar() {
        for (r in listOf(Route.Settings, Route.SettingsPage("appearance"), Route.Calendars, Route.Groups, Route.Group("g1"), Route.Licenses)) assertFalse("$r", r.fullScreen)
        assertTrue(Route.Card("t1").fullScreen)
    }
}
