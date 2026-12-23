package com.ensydo.nativeapp.screens.reminders

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.down
import androidx.compose.ui.test.moveBy
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.up
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.captureRoboImage
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import androidx.compose.foundation.background
import androidx.compose.ui.Modifier
import org.json.JSONObject
import androidx.compose.ui.unit.dp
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
        private val watchers = CopyOnWriteArrayList<() -> Unit>()

        /** The screen's model now. */
        @Volatile var model = MODEL

        /** The model an event leaves, if it changes it. */
        var after: (JSONObject) -> String? = { null }

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            keys.add(key)
            watchers.add(onChange)
            onChange()
            return AutoCloseable { watchers.remove(onChange) }
        }

        override fun read(key: String): String = model

        override fun send(event: () -> JSONObject) {
            val e = event()
            sent.add(e)
            after(e)?.let { m -> model = m; watchers.forEach { it() } }
        }
    }

    private val core = Fake()

    private fun show(missed: Int = 3) {
        val vm = RemindersViewModel(core)
        rule.setContent {
            EnsydoTheme {
                val state by vm.state.collectAsState()
                // The app's page colour under the page, as the app draws it.
                androidx.compose.foundation.layout.Box(Modifier.background(LocalColors.current.background)) { RemindersContent(
                    state,
                    "11:00",
                    remember { Chrome() },
                    rememberLazyListState(),
                    ReminderActions(onKind = vm::toggle, onSeen = vm::seen, onDone = vm::done, onSnooze = vm::snooze),
                ) }
            }
        }
        await { count("reminder-missed") == missed }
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

    private fun swipe(id: String, dx: Float) = rule.onNodeWithTag("reminder-open-$id").performTouchInput {
        down(Offset(centerX, centerY))
        moveBy(Offset(dx / 2f, 0f))
        moveBy(Offset(dx / 2f, 0f))
        up()
    }

    private fun labels(id: String): List<String> =
        rule.onNodeWithTag("reminder-open-$id").fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty().map { it.label }

    // @feature:reminders.swipe
    @Test
    fun aSwipeLeftLaysSeenAndSnoozeOpenAndRightClosesThem() {
        show()
        swipe("t1", -600f)
        rule.waitForIdle()
        // As tall as the row, not only as its icon and word.
        rule.onAllNodesWithTag("reminder-swipe-seen")[0].assertHeightIsAtLeast(44.dp)
        val left = rule.onNodeWithTag("reminder-open-t1").getBoundsInRoot().left
        rule.onAllNodesWithTag("reminder-swipe-seen")[0].assertIsDisplayed().performClick()
        await { seen().size == 1 }
        assertEquals("t1", seen().single().getJSONArray("ids").getString(0))
        // Acting closes it: the row is back in place, its actions gone from TalkBack.
        rule.waitForIdle()
        assertTrue(rule.onNodeWithTag("reminder-open-t1").getBoundsInRoot().left > left)
        rule.onAllNodesWithTag("reminder-swipe-seen").assertCountEquals(0)
        // Open again, Snooze snoozes.
        swipe("t1", -600f)
        rule.waitForIdle()
        rule.onAllNodesWithTag("reminder-swipe-snooze")[0].performClick()
        await { core.sent.any { it.optString("event") == "snooze" && it.optString("id") == "t1" } }
        // Open, a swipe to the right closes it: its buttons are out of reach, TalkBack's too.
        swipe("t1", -600f)
        rule.waitForIdle()
        rule.onAllNodesWithTag("reminder-swipe-seen").assertCountEquals(1)
        swipe("t1", 600f)
        rule.waitForIdle()
        rule.onAllNodesWithTag("reminder-swipe-seen").assertCountEquals(0)
        rule.onAllNodesWithTag("reminder-swipe-snooze").assertCountEquals(0)
    }

    // @feature:reminders.swipe
    @Test
    fun theNextRowSwipesOnceTheOneAboveIsGone() {
        core.model = missed(row("t1", 1797325200000L, false), row("t2", 1797321600000L, false))
        core.after = { e -> if (e.optString("event") == "snooze") missed(row("t2", 1797321600000L, false)) else null }
        show(missed = 2)
        swipe("t1", -600f)
        rule.waitForIdle()
        rule.onAllNodesWithTag("reminder-swipe-snooze")[0].performClick()
        await { count("reminder-missed") == 1 }
        // t2 now where t1 was: its own swipe still lays its actions open.
        swipe("t2", -600f)
        rule.waitForIdle()
        rule.onAllNodesWithTag("reminder-swipe-snooze")[0].assertIsDisplayed().performClick()
        await { core.sent.any { it.optString("event") == "snooze" && it.optString("id") == "t2" } }
    }

    // @feature:reminders.swipe
    @Test
    fun talkBackOffersWhatTheSwipeLaysOpen() {
        show()
        // A new task's: both; a routine's: Seen only; a seen task's: Snooze only.
        assertEquals(listOf("Seen", "Snooze"), labels("t1"))
        assertEquals(listOf("Seen"), labels("walk"))
        assertEquals(listOf("Snooze"), labels("old"))
        val snooze = rule.onNodeWithTag("reminder-open-old").fetchSemanticsNode().config[SemanticsActions.CustomActions].single()
        rule.runOnUiThread { snooze.action() }
        await { core.sent.any { it.optString("event") == "snooze" && it.optString("id") == "old" } }
    }

    private fun laidOpen(name: String) {
        show()
        rule.onNodeWithTag("reminder-open-t1").performTouchInput {
            down(Offset(centerX, centerY))
            moveBy(Offset(-300f, 0f))
            moveBy(Offset(-300f, 0f))
            up()
        }
        rule.waitForIdle()
        // The page with its background (the section alone is see-through).
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }

    // @feature:reminders.swipe
    @Test
    fun swipeOpenLight() = laidOpen("reminder-swipe-light")

    // @feature:reminders.swipe
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun swipeOpenDark() = laidOpen("reminder-swipe-dark")

    private companion object {
        /** The screen with these new missed reminders. */
        private fun missed(vararg rows: String) = """
            {"screen":"reminders","missed":[${rows.joinToString(",") { """{"last":$it,"occs":["2026-12-15"],"seen":false,"today":true}""" }}],
             "unseen":${rows.size},"days":[],"kinds":[{"kind":"task","count":${rows.size},"on":false}],"nextChangeAt":null}
        """.trimIndent()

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
