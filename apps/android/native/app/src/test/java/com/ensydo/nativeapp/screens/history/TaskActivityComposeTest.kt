package com.ensydo.nativeapp.screens.history

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.nativeapp.ui.CardActionCalls
import com.ensydo.nativeapp.ui.CardMoreSheet
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.cardActionEntries
import java.util.concurrent.CopyOnWriteArrayList
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A task's own Activity from its card's ⋯ sheet, over a fake core: the task's key, its lines, Show more. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class TaskActivityComposeTest : NotesComposeTest() {
    private class Fake(val model: String = MODEL) : ScreenSource {
        val keys = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            keys.add(key)
            onChange()
            return AutoCloseable { }
        }

        override fun read(key: String): String = model

        override fun send(event: () -> JSONObject) {}
    }

    private val core = Fake()

    private fun tap(tag: String) = rule.onNode(hasTestTag(tag) and inSight).performClick()

    // @feature:tasks.activity
    @Test
    fun itsActivityOpensFromTheCardsMoreAndShowsWhatHappenedToIt() {
        rule.setContent {
            EnsydoTheme {
                val entries = cardActionEntries(TaskRow("t1", "Paint the fence", done = false, listId = "l1"), CardModel("Paint the fence", ""), CardActionCalls(screens = core))
                CardMoreSheet(visible = true, entries = entries, onPick = { it.onClick() }, onDismiss = {})
            }
        }
        // (Nothing is watched before it opens: a task's history is worked out only then.)
        assertEquals(0, core.keys.size)
        tap("menu-more")
        tap("menu-activity")
        await { count("history-event") == 2 }
        assertEquals(JSONObject("""{"screen":"activity","task":"t1"}""").toString(), core.keys.first())
        await { rule.onAllNodes(hasText("Bob", substring = true)).fetchSemanticsNodes().isNotEmpty() }
        tap("history-more")
        await { JSONObject(core.keys.last()).optInt("limit") == 120 }
    }

    // @feature:tasks.activity
    @Test
    fun itsEntrySaysHowManyEventsTheTaskHasWhileTheMenuShows() {
        var counting by mutableStateOf(false)
        rule.setContent {
            EnsydoTheme {
                val entries = cardActionEntries(TaskRow("t1", "Paint the fence", done = false, listId = "l1"), CardModel("Paint the fence", ""), CardActionCalls(screens = core), counting = counting)
                CardMoreSheet(visible = true, entries = entries, onPick = { it.onClick() }, onDismiss = {})
            }
        }
        // (While the card's ⋯ is closed nothing is counted: the core walks every event for it.)
        tap("menu-more")
        rule.waitForIdle()
        assertEquals(0, core.keys.size)
        assertTrue(rule.onAllNodes(hasText("Activity")).fetchSemanticsNodes().isNotEmpty())
        counting = true
        await { rule.onAllNodes(hasText("Activity (75)")).fetchSemanticsNodes().isNotEmpty() }
        // (The two counts of the menu, each asked for once: its events and what links to it.)
        val asked = listOf("""{"screen":"activity","task":"t1"}""", """{"screen":"mentions","task":"t1"}""")
        assertEquals(asked.map { JSONObject(it).toString() }, core.keys.map { JSONObject(it).toString() }.sorted())
    }

    // @feature:tasks.activity
    @Test
    fun aTaskWithNoEventsKeepsItsActivityEntryWithoutACount() {
        val none = Fake(MODEL.replace("\"total\":75", "\"total\":0"))
        var counting by mutableStateOf(false)
        rule.setContent {
            EnsydoTheme {
                val entries = cardActionEntries(TaskRow("t1", "Paint the fence", done = false, listId = "l1"), CardModel("Paint the fence", ""), CardActionCalls(screens = none), counting = counting)
                CardMoreSheet(visible = true, entries = entries, onPick = { it.onClick() }, onDismiss = {})
            }
        }
        tap("menu-more")
        rule.waitForIdle()
        assertEquals(1, rule.onAllNodes(hasTestTag("menu-activity")).fetchSemanticsNodes().size)
        counting = true
        await { none.keys.isNotEmpty() }
        rule.waitForIdle()
        // (It stays where it was: no row leaves the open sheet under the finger.)
        assertEquals(1, rule.onAllNodes(hasTestTag("menu-activity")).fetchSemanticsNodes().size)
        assertTrue(rule.onAllNodes(hasText("Activity (", substring = true)).fetchSemanticsNodes().isEmpty())
    }

    private companion object {
        private const val BOB = """{"id":"bob","name":"Bob","you":false,"avatar":{"picture":null,"color":"teal","letters":"B"}}"""

        val MODEL = """{"screen":"activity","any":true,"people":[],"lists":[],"kinds":[],"filtering":false,
            "cards":[{"key":"a","item":"t1","day":{"date":"2026-12-16","time":null,"days":0,"word":"today"},"firstOfDay":true,"title":"Paint the fence",
             "onList":false,"lines":[
              {"key":"c2","kind":"completed","by":$BOB,"fresh":false,"says":[{"said":"completed","count":1}],"viaAi":false,"when":{"today":false,"time":"11:00"},"entries":1},
              {"key":"c1","kind":"created","by":$BOB,"fresh":false,"says":[{"said":"created","count":1}],"viaAi":false,"when":{"today":false,"time":"09:00"},"entries":1}],
             "folded":0,"fresh":0}],
            "more":true,"total":75}"""
    }
}
