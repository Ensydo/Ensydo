package com.ensydo.nativeapp.links

import android.content.ClipboardManager
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.CopyOnWriteArrayList

/**
 * A link the app is opened with (views.url-links): its route on the back stack, Back returning to
 * where the user was (or leaving the app on a cold start), its task's card, the toast for one this
 * device lacks; and Copy link's URL on the clipboard.
 */
@RunWith(RobolectricTestRunner::class)
class LinkOpenerTest {
    /** A core that answers as screens/link.rs does, for a few paths; the first [loadingFor] asks before its records are read. */
    private class Core(var loadingFor: Int = 0) : ScreenSource {
        val shared = CopyOnWriteArrayList<JSONObject>()

        override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
        override fun read(key: String): String? = null
        override fun send(event: () -> JSONObject) = Unit

        override fun link(input: String): String {
            if (loadingFor-- > 0) return """{"loading":true}"""
            return when (Uri.parse(JSONObject(input).getString("url")).path) {
                "/t/M1lkM1lk" -> if (JSONObject(input).getString("url").endsWith("#c-C0mment1")) {
                    """{"view":"list","id":"l1","task":"t1","comment":"C0mment1","row":{"id":"t1","title":"Milk","done":false,"listId":"l1"}}"""
                } else {
                    """{"view":"list","id":"l1","task":"t1","row":{"id":"t1","title":"Milk","done":false,"listId":"l1"}}"""
                }
                "/today" -> """{"view":"today"}"""
                // A list goes by its code; its whole ID leads nowhere (the core's screens_link.rs).
                "/l/0c5e6f13" -> """{"view":"list","id":"7c1d9e52-3b6a-4f08-8d47-2a9b0c5e6f13"}"""
                "/l/7c1d9e52-3b6a-4f08-8d47-2a9b0c5e6f13" -> """{"unknown":true}"""
                "/settings/account" -> """{"view":"settings","section":"account"}"""
                "/t/AAAAAAAA" -> """{"unknown":true}"""
                else -> "{}"
            }
        }

        override fun shareLink(input: String): String {
            val i = JSONObject(input)
            shared += i
            val server = if (i.isNull("server")) "https://app.ensydo.com" else i.getString("server")
            val path = if (i.isNull("task")) "/l/${i.getString("list").takeLast(8)}" else "/t/${i.getString("task").takeLast(8)}"
            return JSONObject().put("url", server + path).toString()
        }
    }

    private fun urlOf(intent: Intent) = intent.dataString!!

    private fun view(url: String) = Intent(Intent.ACTION_VIEW, Uri.parse(url))

    // @feature:views.url-links
    @Test
    fun aLinkWhileTheAppIsOpenGoesOnTopAndBackReturns() = runBlocking {
        val nav = Nav(Route.Upcoming)
        nav.go(Route.Tag("home"))
        val opener = LinkOpener(Core(), nav) {}
        assertTrue(opener.open(urlOf(view("https://app.ensydo.com/today")), fresh = false))
        assertEquals(listOf(Route.Upcoming, Route.Tag("home"), Route.Today), nav.stack.value)
        assertTrue(nav.back())
        assertEquals(listOf(Route.Upcoming, Route.Tag("home")), nav.stack.value)
    }

    /** 48V5Jn4B: the tap opened the app and nothing more, as its link had the list's ID for the code. */
    // @feature:capture.list-widget
    @Test
    fun aWidgetsListOpensByItsId() = runBlocking {
        val list = "7c1d9e52-3b6a-4f08-8d47-2a9b0c5e6f13"
        val nav = Nav(Route.Upcoming)
        var unknown = 0
        val opener = LinkOpener(Core(loadingFor = 1), nav) { unknown++ }
        assertTrue(opener.openList(list, fresh = false))
        assertEquals(listOf(Route.Upcoming, Route.List(list)), nav.stack.value)
        assertEquals(0, unknown)
    }

    // @feature:comments.links
    @Test
    fun aCommentsLinkOpensItsTaskAndAsksForTheCommentUntilItsShown() = runBlocking {
        val opener = LinkOpener(Core(), Nav()) {}
        assertTrue(opener.open("https://app.ensydo.com/t/M1lkM1lk#c-C0mment1", fresh = false))
        assertEquals("Milk", opener.arrival.value?.task?.title)
        assertEquals(CommentAim("t1", "C0mment1"), opener.aim.value)
        opener.aimed()
        assertNull(opener.aim.value)
        // A link to the task alone asks for no comment (and drops one asked for before).
        opener.aimAt("t1", "Other111")
        assertTrue(opener.open("https://app.ensydo.com/t/M1lkM1lk", fresh = false))
        assertNull(opener.aim.value)
    }

    // @feature:views.url-links @feature:tasks.copy-link
    @Test
    fun aTasksLinkOpensItsListAndItsCardOverIt() = runBlocking {
        val nav = Nav()
        val opener = LinkOpener(Core(), nav) {}
        assertTrue(opener.open(urlOf(view("https://app.ensydo.com/t/M1lkM1lk")), fresh = false))
        assertEquals(listOf(Route.Inbox, Route.List("l1")), nav.stack.value)
        assertEquals("Milk", opener.arrival.value?.task?.title)
        val first = opener.arrival.value!!
        // Another link meanwhile: the first one's end isn't its.
        assertTrue(opener.open("https://app.ensydo.com/t/M1lkM1lk", fresh = false))
        opener.arrived(first)
        assertEquals("Milk", opener.arrival.value?.task?.title)
        opener.arrived(opener.arrival.value!!)
        assertNull(opener.arrival.value)
        assertTrue(nav.back())
        assertEquals(Route.Inbox, nav.current)
    }

    // @feature:views.url-links
    @Test
    fun aLinkThatStartedTheAppTakesTheStacksPlaceSoBackLeaves() = runBlocking {
        val nav = Nav()
        // (Asked before the start has read the records: asked again.)
        val opener = LinkOpener(Core(loadingFor = 2), nav) {}
        assertTrue(opener.open(urlOf(view("https://app.ensydo.com/settings/account")), fresh = true))
        assertEquals(listOf(Route.Settings, Route.SettingsPage("account")), nav.stack.value)
        assertTrue(nav.back())
        assertFalse(nav.back())
    }

    // @feature:views.url-links
    @Test
    fun aTaskOrListThisDeviceLacksIsSaidAndNothingMoves() = runBlocking {
        val nav = Nav(Route.Today)
        var said = 0
        val opener = LinkOpener(Core(), nav) { said++ }
        assertTrue(opener.open("https://app.ensydo.com/t/AAAAAAAA", fresh = false))
        assertEquals(1, said)
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
        // Not one of ours: nothing happens.
        assertFalse(opener.open("https://app.ensydo.com/nope", fresh = false))
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
    }

    // @feature:views.url-links @feature:tasks.copy-link
    @Test
    fun copyLinkPutsTheTasksAndListsLinksOnTheClipboard() = runBlocking {
        val core = Core()
        val opener = LinkOpener(core, Nav()) {}
        val context = ApplicationProvider.getApplicationContext<android.app.Application>()
        val clipboard = context.getSystemService(ClipboardManager::class.java)
        val server = linkServer(Session("https://tasks.example.org", "a@example.org", "u1", "tok"))
        putOnClipboard(context, opener.share("listGr0cerys", "taskM1lkM1lk", server)!!)
        assertEquals("https://tasks.example.org/t/M1lkM1lk", clipboard.primaryClip!!.getItemAt(0).text.toString())
        // "Just this device": the default server's link.
        putOnClipboard(context, opener.share("listGr0cerys", null, linkServer(Session.local()))!!)
        assertEquals("https://app.ensydo.com/l/Gr0cerys", clipboard.primaryClip!!.getItemAt(0).text.toString())
        assertTrue(core.shared.last().isNull("server"))
    }
}
