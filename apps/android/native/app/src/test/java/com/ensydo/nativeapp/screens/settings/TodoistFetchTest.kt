package com.ensydo.nativeapp.screens.settings

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.Instant

/**
 * Reading a Todoist account (the web's `readTodoist` tests): the token in the header, everything
 * open from one sync call, completed tasks page by page, a plan without the archive still read,
 * a refused token said as such, a token that can't go in a header refused before any request, and
 * an answer over the cap refused.
 */
@RunWith(RobolectricTestRunner::class)
class TodoistFetchTest {
    private val now = Instant.parse("2026-11-02T12:00:00Z")

    private class Calls(val answer: (String) -> TodoistAnswer) : TodoistFetch.Get {
        val urls = mutableListOf<String>()
        val auths = mutableSetOf<String>()
        override fun fetch(url: String, auth: String, body: String?): TodoistAnswer {
            urls.add(url)
            auths.add(auth)
            return answer(url)
        }
    }

    private val sync = JSONObject().put("projects", JSONArray().put(JSONObject().put("id", "p1"))).toString()

    @Test
    fun readsTheOpenTasksAndTheCompletedOnesPageByPage() {
        val calls = Calls { url ->
            when {
                url.endsWith("/sync") -> TodoistAnswer(200, sync)
                "cursor=c2" in url -> TodoistAnswer(200, """{"items":[{"id":"t2"}],"next_cursor":null}""")
                "by_completion_date" in url && "until=2026-11-02" in url -> TodoistAnswer(200, """{"items":[{"id":"t1"}],"next_cursor":"c2"}""")
                else -> TodoistAnswer(200, """{"items":[]}""")
            }
        }
        val data = TodoistFetch.read(" tok ", now, calls)
        assertEquals(setOf("Bearer tok"), calls.auths)
        assertEquals("p1", data.getJSONArray("projects").getJSONObject(0).getString("id"))
        val completed = data.getJSONArray("completed")
        assertEquals(listOf("t1", "t2"), List(completed.length()) { completed.getJSONObject(it).getString("id") })
        // The sync, two pages of the newest three months, then the three windows before.
        assertEquals(1 + 2 + 3, calls.urls.size)
    }

    @Test
    fun withoutTheCompletedArchiveTheOpenTasksAreStillRead() {
        val calls = Calls { url -> if (url.endsWith("/sync")) TodoistAnswer(200, sync) else TodoistAnswer(403, "") }
        val data = TodoistFetch.read("tok", now, calls)
        assertEquals(0, data.getJSONArray("completed").length())
        assertEquals(2, calls.urls.size)
    }

    @Test
    fun aRefusedTokenIsSaidAsSuch() {
        assertThrows(TodoistAuthException::class.java) { TodoistFetch.read("bad", now, Calls { TodoistAnswer(401, "") }) }
        val other = runCatching { TodoistFetch.read("tok", now, Calls { TodoistAnswer(500, "") }) }.exceptionOrNull()
        assertTrue(other is TodoistStatusException && other.status == 500)
    }

    /** A token with a line break in it never reaches a header (whose error would carry it): it's refused before any request. */
    @Test
    fun aTokenThatCantGoInAHeaderIsRefusedWithoutARequest() {
        val calls = Calls { TodoistAnswer(200, sync) }
        assertThrows(TodoistAuthException::class.java) { TodoistFetch.read("tok\nen", now, calls) }
        assertThrows(TodoistAuthException::class.java) { TodoistFetch.read("tök", now, calls) }
        assertEquals(0, calls.urls.size)
    }

    @Test
    fun anAnswerOverTheCapIsRefused() {
        assertEquals("abc", TodoistFetch.readCapped("abc".byteInputStream(), max = 3))
        assertThrows(TodoistTooLargeException::class.java) { TodoistFetch.readCapped("abcd".byteInputStream(), max = 3) }
    }
}
