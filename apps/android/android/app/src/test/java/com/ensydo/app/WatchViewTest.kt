package com.ensydo.app

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class WatchViewTest : AppTest() {

    private fun task(id: String, title: String, occ: String = "", date: String? = null) =
        JSONObject().put("id", id).put("title", title).put("due", "9:00").put("late", false).put("priority", 2).put("occ", occ)
            .also { if (date != null) it.put("date", date) }

    private fun lists() = JSONArray()
        .put(JSONObject().put("id", "in").put("name", "Inbox").put("inbox", true))
        .put(JSONObject().put("id", "g").put("name", "Groceries").put("inbox", false).put("area", "Home"))

    private fun ids(a: JSONArray) = (0 until a.length()).map { a.getJSONObject(it).getString("id") }

    @Test
    fun theViewHasTodayUpcomingAndTheListsWithTheirArea() {
        snapshot(
            "today" to JSONArray().put(task("a", "Standup", "2030-01-10")),
            "upcoming" to JSONArray().put(task("b", "Dentist", "2030-01-12", "2030-01-12")),
            "lists" to lists(),
            "reminders" to JSONArray().put(JSONObject().put("id", "a")),
        )
        val v = WatchView.build(c)
        assertEquals(1, v.getInt("v"))
        assertTrue(v.getBoolean("ready"))
        assertEquals(JSONObject().put("id", "a").put("title", "Standup").put("due", "9:00").put("late", false).put("priority", 2).put("occ", "2030-01-10").toString(), v.getJSONArray("today").getJSONObject(0).toString())
        assertEquals("2030-01-12", v.getJSONArray("upcoming").getJSONObject(0).getString("date"))
        assertEquals("Home › Groceries", v.getJSONArray("lists").getJSONObject(1).getString("name"))
        // Nothing else of the snapshot goes to the watch (reminders, links, the language).
        assertEquals(setOf("v", "ready", "today", "upcoming", "inbox", "lists"), v.keys().asSequence().toSet())
    }

    @Test
    fun aTasksDetailsGoToTheWatchShortened() {
        val lines = JSONArray()
        repeat(6) { lines.put(JSONObject().put("text", "Line $it").put("done", it == 0)) }
        val t = task("a", "Party").put("notes", "x".repeat(500)).put("checklist", lines).put("checklistCount", JSONObject().put("done", 1).put("total", 6))
        snapshot("today" to JSONArray().put(t).put(task("b", "Plain")), "lists" to lists())
        val today = WatchView.build(c).getJSONArray("today")
        val a = today.getJSONObject(0)
        assertEquals(WatchView.MAX_NOTES, a.getString("notes").length)
        assertEquals(WatchView.MAX_CHECKLIST, a.getJSONArray("checklist").length())
        assertTrue(a.getJSONArray("checklist").getJSONObject(0).getBoolean("done"))
        assertEquals(6, a.getJSONObject("checklistCount").getInt("total"))
        // Without details, none are sent.
        val b = today.getJSONObject(1)
        assertFalse(b.has("notes") || b.has("checklist") || b.has("checklistCount"))
    }

    @Test
    fun theViewHasTheInboxWithoutWhatWasTickedHere() {
        snapshot("today" to JSONArray(), "inbox" to JSONArray().put(task("a", "A", "2030-01-10")).put(task("b", "B")), "lists" to lists())
        Reminders.done(c, "a", "2030-01-10")
        assertEquals(listOf("b"), ids(WatchView.build(c).getJSONArray("inbox")))
        // An older phone app's snapshot has no Inbox: an empty one.
        snapshot("today" to JSONArray(), "lists" to lists())
        assertEquals(0, WatchView.build(c).getJSONArray("inbox").length())
    }

    @Test
    fun whatWasTickedHereIsLeftOutUntilApplied() {
        snapshot("today" to JSONArray().put(task("a", "A", "2030-01-10")).put(task("b", "B")), "lists" to lists())
        Reminders.done(c, "a", "2030-01-10")
        assertEquals(listOf("b"), ids(WatchView.build(c).getJSONArray("today")))
    }

    @Test
    fun localModeIsReadyLikeAnAccount() {
        // Local mode (no account, no server) writes the same snapshot: the watch works with it.
        snapshot("locale" to "en", "reminders" to JSONArray(), "today" to JSONArray().put(task("a", "A")), "upcoming" to JSONArray(), "lists" to JSONArray().put(JSONObject().put("id", "in").put("name", "Inbox").put("inbox", true)))
        val v = WatchView.build(c)
        assertTrue(v.getBoolean("ready"))
        assertEquals(listOf("a"), ids(v.getJSONArray("today")))
    }

    @Test
    fun neverSetUpOrLoggedOutIsNotReady() {
        val v = WatchView.build(c)
        assertFalse(v.getBoolean("ready"))
        assertEquals(0, v.getJSONArray("today").length())
    }

    @Test
    fun longTitlesAndListsAreCutToFitADataItem() {
        val today = JSONArray()
        repeat(80) { today.put(task("t$it", "x".repeat(500))) }
        snapshot("today" to today, "lists" to lists())
        val v = WatchView.build(c)
        assertEquals(WatchView.MAX_TODAY, v.getJSONArray("today").length())
        assertEquals(WatchView.MAX_TITLE, v.getJSONArray("today").getJSONObject(0).getString("title").length)
        assertTrue(v.toString().length < 100_000)
    }

    @Test
    fun allThreePagesFullOfLongNonLatinTitlesStillFitADataItem() {
        fun rows(p: String, n: Int) = JSONArray().apply { repeat(n) { put(task("$p$it", "日本語のタスク".repeat(40), date = "2030-01-12")) } }
        snapshot("today" to rows("t", 80), "upcoming" to rows("u", 120), "inbox" to rows("i", 80), "lists" to lists())
        val v = WatchView.build(c)
        assertTrue(v.toString().toByteArray(Charsets.UTF_8).size <= WatchView.MAX_BYTES)
        // The Inbox goes first, Today last.
        assertEquals(WatchView.MAX_TODAY, v.getJSONArray("today").length())
        assertTrue(v.getJSONArray("inbox").length() < WatchView.MAX_INBOX)
    }

    private fun msg(vararg fields: Pair<String, Any>) = JSONObject().apply { for ((k, x) in fields) put(k, x) }.toString().toByteArray()

    @Test
    fun aTaskFromTheWatchIsQueuedOnceWithItsList() {
        assertTrue(WatchView.handle(c, WatchView.PATH_ADD, msg("qid" to "w1", "title" to " Milk tomorrow ", "list" to "g")))
        // Sent again (the watch didn't hear back): taken once.
        assertTrue(WatchView.handle(c, WatchView.PATH_ADD, msg("qid" to "w1", "title" to " Milk tomorrow ", "list" to "g")))
        val q = queued()
        assertEquals(1, q.size)
        assertEquals("add", q[0].getString("type"))
        assertEquals("Milk tomorrow", q[0].getString("title"))
        assertEquals("g", q[0].getString("list"))
        assertEquals("w1", q[0].getString("qid"))
        assertFalse(q[0].has("orStart"))
    }

    @Test
    fun aTaskFromTheWatchsTodayOrUpcomingCarriesThatDateUnlessTheTitleNamesOne() {
        WatchView.handle(c, WatchView.PATH_ADD, msg("qid" to "w1", "title" to "Milk", "start" to "2030-01-11"))
        WatchView.handle(c, WatchView.PATH_ADD, msg("qid" to "w2", "title" to "Odd", "start" to "soon"))
        val q = queued()
        // As `orStart`: the web code's quick add still takes a date the title names.
        assertEquals("2030-01-11", q[0].getString("orStart"))
        assertFalse(q[0].has("start"))
        assertFalse(q[1].has("orStart"))
    }

    @Test
    fun aTickFromTheWatchIsQueuedAsDoneForItsOccurrence() {
        snapshot("today" to JSONArray().put(task("a", "A", "2030-01-10")), "lists" to lists())
        assertTrue(WatchView.handle(c, WatchView.PATH_DONE, msg("qid" to "w2", "id" to "a", "occ" to "2030-01-10")))
        assertTrue(WatchView.handle(c, WatchView.PATH_DONE, msg("qid" to "w2", "id" to "a", "occ" to "2030-01-10")))
        val q = queued()
        assertEquals(1, q.size)
        assertEquals("done", q[0].getString("type"))
        assertEquals("a", q[0].getString("itemId"))
        assertEquals("2030-01-10", q[0].getString("occ"))
        assertTrue(Reminders.isDone(c, "a", "2030-01-10"))
    }

    @Test
    fun helloRepublishesAndOtherMessagesAreRefused() {
        var asked = 0
        assertTrue(WatchView.handle(c, WatchView.PATH_HELLO, ByteArray(0)) { asked++ })
        assertEquals(1, asked)
        assertFalse(WatchView.handle(c, "/other", msg("qid" to "x")))
        assertFalse(WatchView.handle(c, WatchView.PATH_ADD, "{oops".toByteArray()))
        assertFalse(WatchView.handle(c, WatchView.PATH_ADD, msg("title" to "no qid")))
        // An empty title is taken (so the watch stops sending) but adds nothing.
        assertTrue(WatchView.handle(c, WatchView.PATH_ADD, msg("qid" to "w3", "title" to "  ")))
        assertEquals(0, queued().size)
    }

    @Test
    fun theWatchesIdsAreRememberedBoundedly() {
        repeat(250) { WatchView.handle(c, WatchView.PATH_ADD, msg("qid" to "q$it", "title" to "t$it")) }
        assertEquals(250, queued().size)
        // The newest are remembered; the oldest are forgotten (the watch long stopped sending those).
        assertTrue(WatchView.handle(c, WatchView.PATH_ADD, msg("qid" to "q249", "title" to "again")))
        assertEquals(250, queued().size)
        assertEquals(200, JSONArray(Store.prefs(c).getString("watchSeen", "[]")).length())
    }
}
