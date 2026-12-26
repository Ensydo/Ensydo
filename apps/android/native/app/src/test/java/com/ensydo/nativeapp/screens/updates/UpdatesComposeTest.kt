package com.ensydo.nativeapp.screens.updates

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.hasTestTag
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import java.util.concurrent.CopyOnWriteArrayList
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** For you over a fake core: what shows, its tabs, Show more, and the look when it's left. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class UpdatesComposeTest : NotesComposeTest() {
    private class Fake(private val model: String) : ScreenSource {
        val sent = CopyOnWriteArrayList<JSONObject>()
        val keys = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            keys.add(key)
            onChange()
            return AutoCloseable { }
        }

        override fun read(key: String): String = model

        override fun send(event: () -> JSONObject) {
            sent.add(event())
        }
    }

    private val core = Fake(MODEL)
    private val tabs = CopyOnWriteArrayList<UpdatesTab>()
    private var shown by mutableStateOf(true)
    private var activity = 0

    private fun show() {
        val vm = UpdatesViewModel(core)
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.background(LocalColors.current.background)) {
                    if (shown) {
                        UpdatesScreen(
                            vm,
                            remember { Chrome() },
                            active = true,
                            UpdatesActions(onTab = { tabs.add(it) }, onMore = vm::more, onActivity = { activity++ }),
                        )
                    }
                }
            }
        }
        await { count("feed-card") == 2 }
    }

    private fun looks() = core.sent.filter { it.optString("feature") == "updates" && it.optString("event") == "look" }

    // @feature:updates.for-you
    @Test
    fun othersChangesShowWithWhatsNewAndWhereTheSeenStart() {
        show()
        rule.onNodeWithTag("for-you-summary").assertIsDisplayed()
        assertEquals(1, rule.onAllNodesWithTag("history-new-dot", useUnmergedTree = true).fetchSemanticsNodes().size)
        assertEquals(1, count("feed-seen-line"))
        rule.onNodeWithTag("history-quote", useUnmergedTree = true).assertIsDisplayed()
        // Opening it ticks the core, so what came due shows as missed.
        assertTrue(core.sent.any { it.optString("feature") == "screens" && it.optString("event") == "tick" })
    }

    // @feature:updates.for-you
    @Test
    fun leavingItMarksWhatItShowedSeen() {
        show()
        assertTrue(looks().isEmpty())
        shown = false
        await { looks().size == 1 }
        assertEquals("l1", looks().single().getJSONArray("spaces").getString(0))
    }

    // @feature:updates.for-you
    @Test
    fun aFoldedCardOpensAndShowMoreAsksForMore() {
        show()
        assertEquals(4, count("history-event"))
        rule.onNodeWithTag(Route.Updates.tag).performScrollToNode(hasTestTag("feed-card-more"))
        rule.onNodeWithTag("feed-card-more").performClick()
        await { count("history-event") == 5 }
        rule.onNodeWithTag(Route.Updates.tag).performScrollToNode(hasTestTag("history-more"))
        rule.onNodeWithTag("history-more").performClick()
        await { core.keys.any { JSONObject(it).optInt("limit") == 80 } }
    }

    // @feature:updates.for-you
    @Test
    fun theRemindersTabTakesItsPlace() {
        show()
        rule.onNodeWithTag("updates-tabs-reminders").performClick()
        await { tabs.lastOrNull() == UpdatesTab.Reminders }
    }

    // @feature:updates.for-you
    @Test
    fun allActivityOpensTheActivityPage() {
        show()
        rule.onNodeWithTag(Route.Updates.tag).performScrollToNode(hasTestTag("for-you-all-activity"))
        rule.onNode(hasTestTag("for-you-all-activity") and inSight).performClick()
        await { activity == 1 }
    }

    private companion object {
        private fun line(key: String, fresh: Boolean, said: String) =
            """{"key":"$key","kind":"edited","by":{"id":"bob","name":"Bob","you":false,"avatar":{"picture":null,"color":"teal","letters":"B"}},
            "fresh":$fresh,"says":[{"said":"$said","count":1}],"viaAi":false,"when":{"today":false,"time":"09:00"},"entries":1}"""

        private fun task(id: String) =
            """{"id":"$id","title":"Task $id","done":false,"listId":"l1","listName":"Home","tags":[],"listMark":{"icon":{"kind":"lucide","name":"list"},"color":null,"inbox":false}}"""

        val MODEL = """{"screen":"updates","fresh":1,"nothingNew":false,"missed":[],"cards":[
            {"key":"a","item":"t1","day":{"date":"2026-12-16","time":null,"days":0,"word":"today"},"firstOfDay":true,"task":${task("t1")},
             "onList":false,"lines":[{"key":"c1","kind":"comment","fresh":true,"says":[{"said":"commented","count":1}],"viaAi":false,
              "quote":"See you there","when":{"ago":{"count":5,"unit":"minute"},"today":true,"time":"11:55"},"entries":1}],"folded":0,"fresh":1},
            {"key":"b","item":"t2","day":{"date":"2026-12-15","time":null,"days":-1,"word":"yesterday"},"firstOfDay":true,"task":${task("t2")},
             "onList":false,"lines":[${line("e1", false, "renamed")},${line("e2", false, "setDue")},${line("e3", false, "setTags")},${line("e4", false, "created")}],
             "folded":1,"fresh":0}],
            "seenAt":1,"more":true,"look":["l1"],"empty":false}"""
    }
}
