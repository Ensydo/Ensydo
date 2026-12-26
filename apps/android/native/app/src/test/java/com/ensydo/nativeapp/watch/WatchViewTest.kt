package com.ensydo.nativeapp.watch

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The view the watch gets, in the shape its PhoneView.kt reads. */
@RunWith(RobolectricTestRunner::class)
class WatchViewTest {
    private val c: Context = ApplicationProvider.getApplicationContext()

    private fun due(date: String, time: String?, word: String, days: Int) =
        JSONObject().put("date", date).put("time", time ?: JSONObject.NULL).put("word", word).put("days", days)

    private fun task(id: String, title: String = id, due: JSONObject? = null, late: Boolean = false, occ: String = "") =
        JSONObject().put("id", id).put("title", title).put("due", due ?: JSONObject.NULL).put("late", late).put("priority", 2).put("occ", occ)

    private fun list(id: String, name: String, inbox: Boolean = false, area: JSONObject? = null) =
        JSONObject().put("id", id).put("name", name).put("inbox", inbox).also { if (area != null) it.put("area", area) }

    private fun model(today: List<JSONObject> = emptyList(), upcoming: List<JSONObject> = emptyList(), inbox: List<JSONObject> = emptyList(), lists: List<JSONObject> = emptyList()) =
        JSONObject().put("screen", "watch").put("today", JSONArray(today)).put("upcoming", JSONArray(upcoming)).put("inbox", JSONArray(inbox)).put("lists", JSONArray(lists))

    private fun view(m: JSONObject, done: (String, String) -> Boolean = { _, _ -> false }) = WatchView.of(c, WatchModel.parse(m.toString())!!, done)

    private fun rows(v: JSONObject, page: String) = v.getJSONArray(page).let { a -> (0 until a.length()).map(a::getJSONObject) }

    private fun ids(v: JSONObject, page: String) = rows(v, page).map { it.getString("id") }

    // @feature:capture.watch
    @Test
    fun aTaskHasWhatTheWatchReads() {
        val v = view(model(today = listOf(task("a", "Standup", due("2030-01-10", "09:00", "today", 0), occ = "2030-01-10"))))
        assertEquals(1, v.getInt("v"))
        assertTrue(v.getBoolean("ready"))
        assertEquals(setOf("v", "ready", "today", "upcoming", "inbox", "lists"), v.keys().asSequence().toSet())
        val a = rows(v, "today").single()
        assertEquals(setOf("id", "title", "due", "late", "priority", "occ"), a.keys().asSequence().toSet())
        assertEquals(listOf("a", "Standup", "2030-01-10"), listOf("id", "title", "occ").map(a::getString))
        assertEquals(2, a.getInt("priority"))
        assertTrue(a.getString("due"), Regex("0?9:00( AM)?").matches(a.getString("due")))
    }

    // @feature:capture.watch @feature:settings.formats
    @Test
    fun itsTimesAreOnThePickedClock() {
        val m = model(today = listOf(task("a", due = due("2030-01-10", "19:05", "today", 0))))
        assertEquals(listOf("19:05", "7:05 PM"), listOf("24", "12").map { rows(view(m.put("timeFormat", it)), "today").single().getString("due") })
    }

    // @feature:capture.watch
    @Test
    fun aDateIsSaidWhereThePageDoesnt() {
        val today = due("2030-01-10", null, "today", 0)
        val before = due("2030-01-09", null, "yesterday", -1)
        val next = due("2030-01-11", null, "tomorrow", 1)
        val v = view(model(listOf(task("a", due = before, late = true), task("b", due = today)), listOf(task("c", due = next)), listOf(task("d", due = next), task("e"))))
        assertEquals(listOf("Yesterday", ""), rows(v, "today").map { it.getString("due") })
        // Upcoming groups by day: the day is its own field.
        assertEquals(listOf("" to "2030-01-11"), rows(v, "upcoming").map { it.getString("due") to it.getString("date") })
        assertEquals(listOf("Tomorrow", ""), rows(v, "inbox").map { it.getString("due") })
        assertFalse(rows(v, "inbox").any { it.has("date") })
    }

    // @feature:capture.watch
    @Test
    fun listsHaveTheirAreaAndTheInboxItsNameHere() {
        val named = JSONObject().put("kind", "named").put("name", "Home")
        val v = view(
            model(
                lists = listOf(
                    list("in", "whatever", inbox = true),
                    list("g", "Groceries", area = named),
                    list("s", "Trip", area = JSONObject().put("kind", "sharedWithYou")),
                    list("d", "Plans", area = JSONObject().put("kind", "default")),
                    list("p", "Plain"),
                ),
            ),
        )
        assertEquals(listOf("Inbox", "Home › Groceries", "Shared with you › Trip", "Personal › Plans", "Plain"), rows(v, "lists").map { it.getString("name") })
        assertEquals(listOf(true, false, false, false, false), rows(v, "lists").map { it.getBoolean("inbox") })
    }

    // @feature:capture.watch
    @Test
    fun aTasksDetailsGoAlong() {
        val lines = JSONArray().put(JSONObject().put("text", "Cake").put("done", true))
        val t = task("a").put("notes", "Bring candles").put("checklist", JSONObject().put("lines", lines).put("done", 1).put("total", 6))
        val (a, b) = rows(view(model(listOf(t, task("b")))), "today")
        assertEquals("Bring candles", a.getString("notes"))
        assertEquals("Cake", a.getJSONArray("checklist").getJSONObject(0).getString("text"))
        assertTrue(a.getJSONArray("checklist").getJSONObject(0).getBoolean("done"))
        assertEquals(6, a.getJSONObject("checklistCount").getInt("total"))
        assertFalse(b.has("notes") || b.has("checklist") || b.has("checklistCount"))
    }

    // @feature:capture.watch
    @Test
    fun aTickedOccurrenceIsLeftOut() {
        val m = model(today = listOf(task("a", occ = "2030-01-10"), task("b")), inbox = listOf(task("a", occ = "2030-01-11")))
        val v = view(m) { id, occ -> id == "a" && occ == "2030-01-10" }
        assertEquals(listOf("b"), ids(v, "today"))
        // Its next one isn't ticked.
        assertEquals(listOf("a"), ids(v, "inbox"))
    }

    // @feature:capture.watch
    @Test
    fun longNonLatinTitlesStillFitADataItem() {
        fun full(p: String, n: Int) = List(n) { task("$p$it", "日本語のタスク".repeat(28), due("2030-01-12", null, "weekday", 2)) }
        val v = view(model(full("t", 60), full("u", 100), full("i", 60)))
        assertTrue(v.toString().toByteArray().size <= WatchView.MAX_BYTES)
        // No more than needed goes: the Inbox first, Today last.
        assertTrue(v.toString().toByteArray().size > WatchView.MAX_BYTES - 1_500)
        assertEquals(60, ids(v, "today").size)
        assertTrue(ids(v, "inbox").size < 60)
    }

    // @feature:capture.watch
    @Test
    fun signedOutIsEmptyAndNotReady() {
        val v = WatchView.signedOut()
        assertFalse(v.getBoolean("ready"))
        for (page in listOf("today", "upcoming", "inbox", "lists")) assertEquals(0, v.getJSONArray(page).length())
        assertNull(WatchModel.parse("""{"screen":"loading"}"""))
    }
}
