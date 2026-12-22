package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.ScreenHub
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.RealCore
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test

/** The core hears which task the card shows, and keeps it in the smart views until it closes (dZMelzwY). */
class CardTaskTest : NotesComposeTest() {
    @Test
    fun theCardsTaskIsToldAndClearedAsItCloses() {
        val ui = Chrome()
        val told = mutableListOf<String?>()
        rule.setContent { TellCardTask(ui) { told += it } }
        rule.waitForIdle()
        fun open(task: TaskRow?) {
            rule.runOnIdle { ui.card = task?.let { CardRequest(it, CardOrigin.None) } }
            rule.waitForIdle()
        }
        open(TaskRow("t1", "One", done = false, listId = "l"))
        open(TaskRow("t2", "Two", done = false, listId = "l"))
        open(null)
        assertEquals(listOf(null, "t1", "t2", null), told)
    }

    @Test
    fun theCoreKeepsItInTodayUntilThen() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val key = """{"screen":"today"}"""
        fun task(id: String, start: String, rev: Long) = RealCore.record(
            id,
            JSONObject().put("kind", "task").put("title", id).put("order", id)
                .put("start", JSONObject().put("date", start).put("time", JSONObject.NULL)),
            rev = rev,
        )
        val records = linkedMapOf(
            "l" to RealCore.record("l", JSONObject().put("name", "Work").put("order", "a0"), type = "list"),
            "t1" to task("t1", "2026-12-15", 1),
            "t2" to task("t2", "2026-12-15", 1),
        )
        RealCore(records).use { core ->
            core.start()
            core.run(RealCore.screens("show").put("key", JSONObject(key)))
            fun shows(id: String) = "\"id\":\"$id\"" in core.screen(key)
            core.run(ScreenHub.cardTaskEvent("t1"))
            // Both are planned for next month: only the card's stays.
            for (id in listOf("t1", "t2")) records[id] = task(id, "2027-01-15", 2)
            core.run(RealCore.screens("changed").put("ids", JSONArray().put("t1").put("t2")))
            assertEquals(listOf(true, false), listOf(shows("t1"), shows("t2")))
            core.run(ScreenHub.cardTaskEvent(null))
            assertEquals(false, shows("t1"))
        }
    }
}
