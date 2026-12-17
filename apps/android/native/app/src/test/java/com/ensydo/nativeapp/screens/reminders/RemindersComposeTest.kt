package com.ensydo.nativeapp.screens.reminders

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArrayList

/** Missed reminders marked seen, one by its ⋯ or all at once; a kind's chip re-keys the screen. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class RemindersComposeTest : NotesComposeTest() {
    /** The core's reminders screen with two unseen and one seen missed reminder. */
    private class Fake : ScreenSource {
        val sent = CopyOnWriteArrayList<JSONObject>()
        val keys = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            keys.add(key)
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String = MODEL

        override fun send(event: () -> JSONObject) {
            sent.add(event())
        }
    }

    private val core = Fake()

    private fun show() {
        val vm = RemindersViewModel(core)
        rule.setContent {
            EnsydoTheme {
                val state by vm.state.collectAsState()
                RemindersContent(
                    state,
                    "11:00",
                    remember { Chrome() },
                    rememberLazyListState(),
                    ReminderActions(onKind = vm::toggle, onSeen = vm::seen, onDone = vm::done, onSnooze = vm::snooze),
                )
            }
        }
        await { count("reminder-missed") == 3 }
    }

    private fun seen() = core.sent.filter { it.optString("feature") == "reminder" && it.optString("event") == "seen" }

    // @feature:reminders.missed
    @Test
    fun aMissedRowsSeenSendsTheSeenEvent() {
        show()
        // Opening the page ticks the core, so what came due moves to Missed.
        assertTrue(core.sent.any { it.optString("feature") == "screens" && it.optString("event") == "tick" })
        rule.onNodeWithTag("reminder-more-t1").performClick()
        rule.onNodeWithTag("reminder-seen-t1").assertIsDisplayed().performClick()
        await { seen().size == 1 }
        val e = seen().single()
        assertEquals("t1", e.getJSONArray("ids").getString(0))
        assertEquals(1797325200000L, e.getLong("at"))
        assertTrue(e.has("now"))
    }

    // @feature:reminders.missed
    @Test
    fun allSeenMarksEveryUnseenOne() {
        show()
        rule.onNodeWithTag("reminders-all-seen").performClick()
        await { seen().size == 2 }
        assertEquals(setOf("t1", "walk"), seen().map { it.getJSONArray("ids").getString(0) }.toSet())
        assertEquals(setOf(1797325200000L, 1797321600000L), seen().map { it.getLong("at") }.toSet())
    }

    // @feature:reminders.missed
    @Test
    fun onlyATaskCanBeSnoozed() {
        show()
        rule.onNodeWithTag("reminder-more-t1").performClick()
        rule.onNodeWithTag("reminder-snooze-t1").assertIsDisplayed().performClick()
        await { core.sent.any { it.optString("event") == "snooze" } }
        rule.onNodeWithTag("reminder-more-walk").performClick()
        rule.onNodeWithTag("reminder-seen-walk").assertIsDisplayed()
        rule.onNodeWithTag("reminder-snooze-walk").assertDoesNotExist()
        rule.onNodeWithTag("reminder-done-walk").assertExists()
    }

    // @feature:reminders.page
    @Test
    fun aKindsChipShowsOnlyThatKind() {
        show()
        rule.onNodeWithTag("reminders-kind-habit").performClick()
        await { core.keys.any { JSONObject(it).optJSONArray("kinds")?.getString(0) == "habit" } }
    }

    private companion object {
        private fun row(id: String, at: Long, habit: Boolean) = """
            {"id":"$id","at":$at,"source":"${if (habit) "habit" else "start"}","occ":"2026-12-15",
             "subject":{"title":"$id","icon":null,"color":null,"habit":$habit,"listId":${if (habit) "null" else "\"u1\""},
                        "listName":${if (habit) "null" else "\"\""},"inbox":${!habit}},
             "kind":"${if (habit) "habit" else "task"}","date":"2026-12-15","time":"09:00",
             "mark":${if (habit) "null" else """{"kind":"lucide","name":"inbox"}"""},"note":{"said":"at","time":"09:00"},
             "checkable":true,"snoozable":${!habit}}
        """.trimIndent()

        val MODEL = """
            {"screen":"reminders","missed":[
              {"last":${row("t1", 1797325200000L, false)},"occs":["2026-12-15"],"seen":false,"today":true},
              {"last":${row("walk", 1797321600000L, true)},"occs":["2026-12-15"],"seen":false,"today":true},
              {"last":${row("old", 1797318000000L, false)},"occs":["2026-12-15"],"seen":true,"today":true}],
             "unseen":2,"days":[],
             "kinds":[{"kind":"task","count":2,"on":false},{"kind":"habit","count":1,"on":false}],
             "nextChangeAt":null}
        """.trimIndent()
    }
}
