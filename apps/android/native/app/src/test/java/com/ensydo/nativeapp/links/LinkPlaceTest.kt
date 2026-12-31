package com.ensydo.nativeapp.links

import com.ensydo.nativeapp.nav.Route
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's answer for a link (screens/link.rs `LinkPlace`), and the routes each opens. org.json is Robolectric's. */
@RunWith(RobolectricTestRunner::class)
class LinkPlaceTest {
    private fun place(json: String) = LinkPlace.parse(JSONObject(json))

    // @feature:views.url-links
    @Test
    fun aTasksLinkIsItsListWithTheTaskAndItsRow() {
        val p = place(
            """{"view":"list","id":"l1","task":"t1","row":{"id":"t1","title":"Milk","done":false,"listId":"l1","listName":"Groceries"}}""",
        )
        assertEquals(LinkPlace(view = "list", id = "l1", task = "t1", row = p.row), p)
        assertEquals("Milk", p.row?.title)
        assertEquals("l1", p.row?.listId)
        assertEquals(listOf<Route>(Route.List("l1")), p.routes())
    }

    // @feature:views.url-links
    @Test
    fun eachViewOpensItsRoute() {
        assertEquals(listOf<Route>(Route.Inbox), place("""{"view":"inbox","id":"in"}""").routes())
        assertEquals(listOf<Route>(Route.Today), place("""{"view":"today"}""").routes())
        assertEquals(listOf<Route>(Route.Upcoming), place("""{"view":"upcoming"}""").routes())
        assertEquals(listOf<Route>(Route.View(Route.ViewKind.Anytime)), place("""{"view":"anytime"}""").routes())
        assertEquals(listOf<Route>(Route.View(Route.ViewKind.Someday)), place("""{"view":"someday"}""").routes())
        assertEquals(listOf<Route>(Route.Routines), place("""{"view":"habits"}""").routes())
        assertEquals(listOf<Route>(Route.Calendar), place("""{"view":"calendar"}""").routes())
        assertEquals(listOf<Route>(Route.Reminders), place("""{"view":"reminders"}""").routes())
        assertEquals(listOf<Route>(Route.Updates), place("""{"view":"updates"}""").routes())
        assertEquals(listOf<Route>(Route.Archive), place("""{"view":"archive"}""").routes())
        assertEquals(listOf<Route>(Route.Trash), place("""{"view":"trash"}""").routes())
        assertEquals(listOf<Route>(Route.Completed), place("""{"view":"completed"}""").routes())
        assertEquals(listOf<Route>(Route.Week), place("""{"view":"week"}""").routes())
        assertEquals(listOf<Route>(Route.Drafts), place("""{"view":"drafts"}""").routes())
        assertEquals(listOf<Route>(Route.Activity), place("""{"view":"activity"}""").routes())
        assertEquals(listOf<Route>(Route.Tag("a/b")), place("""{"view":"tag","tag":"a/b"}""").routes())
        assertEquals(listOf<Route>(Route.Filter("f1")), place("""{"view":"filter","id":"f1"}""").routes())
        assertEquals(listOf<Route>(Route.Settings), place("""{"view":"settings","section":""}""").routes())
        assertEquals(listOf(Route.Settings, Route.SettingsPage("account")), place("""{"view":"settings","section":"account"}""").routes())
        // Calendars is a page of its own, as from Settings' row.
        assertEquals(listOf(Route.Settings, Route.Calendars), place("""{"view":"settings","section":"calendars"}""").routes())
        // So are Groups.
        assertEquals(listOf(Route.Settings, Route.Groups), place("""{"view":"settings","section":"groups"}""").routes())
        // A view the phone has no page for, and a link that isn't one of ours.
        assertEquals(emptyList<Route>(), place("""{"view":"assigned"}""").routes())
        // @feature:notes.view
        assertEquals(listOf<Route>(Route.View(Route.ViewKind.Notes)), place("""{"view":"notes"}""").routes())
        assertEquals(emptyList<Route>(), place("{}").routes())
    }

    // @feature:views.url-links
    @Test
    fun unknownAndLoadingAreSaid() {
        val unknown = place("""{"unknown":true}""")
        assertTrue(unknown.unknown)
        assertNull(unknown.view)
        assertTrue(place("""{"loading":true}""").loading)
        assertFalse(place("{}").unknown)
    }

    @Test
    fun aLinkToShareIsTheCoresUrl() {
        assertEquals("https://app.ensydo.com/l/AbCd1234", ShareLink.parse(JSONObject("""{"url":"https://app.ensydo.com/l/AbCd1234"}""")).url)
    }
}
