package com.ensydo.nativeapp.screens.upcoming

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.PhoneTouch
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.testing.HeldStore
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalWritten
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A task dragged to another day in Upcoming: the days make room where it would land, as a list's rows. */
// A phone's window: on a smaller one the rows are where a drag scrolls the page.
@Config(qualifiers = "w412dp-h915dp-mdpi")
class UpcomingDragTest : NotesComposeTest() {
    private fun row(id: String) =
        """{"id":"$id","listId":"w","listName":"Work","kind":"task","title":"Task $id","done":false,"cancelled":false,""" +
            """"hasNotes":false,"priority":0,"pinned":false,"start":null,"deadline":null}"""

    private fun day(date: String, days: Int, vararg ids: String) =
        """{"kind":"day","date":"$date","days":$days,"rows":[${ids.joinToString(",") { row(it) }}],"drop":{"on":"$date"}}"""

    private fun model(vararg days: String) = UpcomingModel.parse(
        JSONObject("""{"screen":"upcoming","today":"2026-12-16","pinned":[],"groups":[${days.joinToString(",")}],"done":[],"empty":[]}"""),
    )

    private var shown by mutableStateOf(model(day("2026-12-17", 1, "a", "b"), day("2026-12-18", 2, "c"), day("2026-12-19", 3, "d")))
    private val store = HeldStore()
    private val drops = mutableListOf<Pair<String, String>>()

    private fun show() {
        rule.setContent {
            PhoneTouch {
                EnsydoTheme {
                    CompositionLocalProvider(LocalWritten provides store::written) { UpcomingContent(
                        ScreenState.Ready(shown), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> },
                        onDropDay = { id, day -> drops += id to day.toString() },
                    ) }
                }
            }
        }
        rule.waitForIdle()
    }

    private fun top(tag: String) = rule.onNode(hasTestTag(tag) and inSight).getUnclippedBoundsInRoot().top

    /** Holds [tag] and moves it by [dy] dp. */
    private fun drag(tag: String, dy: Float) {
        rule.onNodeWithTag(tag).performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, dy / 2 * density))
            moveBy(Offset(0f, dy / 2 * density))
        }
        rule.waitForIdle()
    }

    // @feature:tasks.drag-reorder
    @Test
    fun theDaysMakeRoomAndTheDropLandsWithoutABounce() {
        show()
        val heading = top("section-day:2026-12-18")
        val under = top("task-c")
        val dy = (top("section-day:2026-12-18") - top("task-a")).value + 50f
        drag("task-a", dy)
        // It would land under the 18th: that heading moves up into its place, the day's own task stays below the gap.
        assertTrue("the heading moved up", top("section-day:2026-12-18") < heading - 20.dp)
        assertEquals(under.value, top("task-c").value, 1f)

        rule.mainClock.autoAdvance = false
        // The row goes from the finger to its new place, never back to its old day.
        val path = mutableListOf(top("task-a").value)
        rule.onNodeWithTag("task-a").performTouchInput { up() }
        path += top("task-a").value
        assertEquals(listOf("a" to """{"on":"2026-12-18"}"""), drops)
        val was = listOf("section-day:2026-12-18", "task-c", "section-day:2026-12-19").associateWith { top(it).value }
        repeat(40) { frame ->
            // The core answers a few frames later.
            if (frame == 4) shown = model(day("2026-12-17", 1, "b"), day("2026-12-18", 2, "a", "c"), day("2026-12-19", 3, "d"))
            rule.mainClock.advanceTimeByFrame()
            for ((tag, y) in was) assertEquals("$tag in frame $frame", y, top(tag).value, 1f)
            path += top("task-a").value
        }
        val end = path.last()
        path.zipWithNext().forEach { (a, b) -> assertTrue("$path", kotlin.math.abs(b - end) <= kotlin.math.abs(a - end) + 1f) }
        val between = minOf(path.first(), end) - 1f..maxOf(path.first(), end) + 1f
        assertTrue("$path", path.all { it in between })
    }

    // As on the web, let go over its own day it stays there.
    // @feature:tasks.drag-reorder
    @Test
    fun aSmallMoveKeepsItsDay() {
        show()
        val heading = top("section-day:2026-12-18")
        drag("task-a", 14f)
        assertEquals(heading.value, top("section-day:2026-12-18").value, 1f)
        rule.onNodeWithTag("task-a").performTouchInput { up() }
        rule.waitForIdle()
        assertTrue("$drops", drops.isEmpty())
    }

    // Refused by the core (no new order comes): the days glide back.
    // @feature:tasks.drag-reorder
    @Test
    fun aDropWithNoAnswerGoesBack() {
        show()
        val own = top("task-a")
        val heading = top("section-day:2026-12-18")
        drag("task-a", (heading - top("task-a")).value + 50f)
        rule.onNodeWithTag("task-a").performTouchInput { up() }
        rule.waitForIdle()
        assertTrue("it waits for the answer", top("section-day:2026-12-18") < heading - 20.dp)
        assertTrue("so does the row, in the gap under the day", top("task-a") > top("section-day:2026-12-18"))
        rule.mainClock.advanceTimeBy(2000)
        rule.waitForIdle()
        assertEquals(heading.value, top("section-day:2026-12-18").value, 1f)
        assertEquals(own.value, top("task-a").value, 1f)
    }

    /** A store that takes 3 seconds to write the drop: the task stays under its new day, and is there after (8nq2R9Xq). */
    // @feature:tasks.drag-reorder
    @Test
    fun aDroppedTaskStaysUntilASlowStoreHasIt() {
        store.hold()
        show()
        drag("task-a", (top("section-day:2026-12-18") - top("task-a")).value + 50f)
        rule.onNodeWithTag("task-a").performTouchInput { up() }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        assertTrue("jumped back to its old day", top("task-a") > top("section-day:2026-12-18"))
        val held = top("task-a")
        store.answer()
        shown = model(day("2026-12-17", 1, "b"), day("2026-12-18", 2, "a", "c"), day("2026-12-19", 3, "d"))
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        assertEquals(held.value, top("task-a").value, 1f)
    }
}
