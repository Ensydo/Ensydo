package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.down
import androidx.compose.ui.test.moveBy
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.up
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.RowSwipe
import com.ensydo.nativeapp.screens.settings.SettingsModel
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

private fun routine(id: String, name: String, kind: String, color: String?, done: Boolean = false, fraction: Double = 0.0, progress: Progress? = null, more: Boolean = false) =
    ListRoutine(id, name, null, color, kind, done, fraction, progress, "home", null, emptyList(), takesPart = true, join = false, more = more)

/** A routine row's swipe (habits.swipe): each way's tap sent, the same for TalkBack, and its layer. */
class RoutineSwipeTest : NotesComposeTest() {
    private val sent = mutableListOf<String>()
    private val taps = RoutineTaps(check = { sent += "check:" + it.id }, skip = { sent += "skip:" + it.id }, open = { sent += "open:$it" })

    private fun show(rows: List<ListRoutine>, swipes: RowSwipe = RowSwipe("complete", "select"), swipe: Boolean = true) {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalSynced provides SettingsModel(swipes = mapOf("task" to swipes))) {
                    Box(Modifier.fillMaxSize().background(LocalColors.current.background).testTag("stage")) {
                        if (swipe) {
                            LazyColumn { routineBlock("routines", rows, folded = false, taps) { Txt("Routines", Type.section, LocalColors.current.foreground) } }
                        } else {
                            // A board's column: no swipe.
                            ListRoutineRow(rows[0], taps)
                        }
                    }
                }
            }
        }
    }

    private fun row(i: Int = 0) = rule.onAllNodesWithTag("list-habit")[i]

    /** From [fromDp] in (else the row's middle), [dx] px sideways. */
    private fun SemanticsNodeInteraction.swipe(dx: Float, fromDp: Float? = null, letGo: Boolean = true) = performTouchInput {
        down(Offset(fromDp?.dp?.toPx() ?: centerX, centerY))
        moveBy(Offset(dx / 2f, 0f))
        moveBy(Offset(dx / 2f, 0f))
        if (letGo) up()
    }

    private fun SemanticsNodeInteraction.actions(): List<String> =
        fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty().map { it.label }

    private fun SemanticsNodeInteraction.act(label: String) {
        val a = fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty().single { it.label == label }
        rule.runOnUiThread { a.action() }
    }

    private val read = routine("r1", "Read", "build", "blue", fraction = 0.6, progress = Progress(12.0, 20.0, "pages"), more = true)

    // @feature:habits.swipe
    @Test
    fun right_checks_in_and_left_skips_today() {
        show(listOf(read))
        row().swipe(600f)
        rule.waitForIdle()
        assertEquals(listOf("check:r1"), sent)
        row().swipe(-600f)
        rule.waitForIdle()
        assertEquals(listOf("check:r1", "skip:r1"), sent)
        // Short of the trigger and slow (no fling): nothing, and the row is back in place.
        row().performTouchInput {
            down(center)
            repeat(6) { moveBy(Offset(10f, 0f), delayMillis = 100) }
            up()
        }
        rule.waitForIdle()
        assertEquals(2, sent.size)
    }

    /** Slowly to [share] of the row's width, held there, then let go: no fling. */
    private fun SemanticsNodeInteraction.slow(share: Float) = performTouchInput {
        down(center)
        repeat(20) { moveBy(Offset(width * share / 20, 0f), delayMillis = 40) }
        advanceEventTime(500)
        up()
    }

    // @feature:habits.swipe
    @Test
    fun a_slow_swipe_past_the_trigger_acts_once_let_go() {
        show(listOf(read))
        row().slow(0.45f)
        rule.waitForIdle()
        assertEquals(listOf("check:r1"), sent)
        row().slow(-0.45f)
        rule.waitForIdle()
        assertEquals(listOf("check:r1", "skip:r1"), sent)
        // Past the half too, where the row's rest would change.
        row().slow(0.7f)
        rule.waitForIdle()
        assertEquals(listOf("check:r1", "skip:r1", "check:r1"), sent)
        // Short of the trigger: nothing.
        row().slow(0.2f)
        rule.waitForIdle()
        assertEquals(3, sent.size)
        // Taken away past the trigger (the back gesture): nothing.
        row().performTouchInput {
            down(center)
            repeat(20) { moveBy(Offset(width * 0.7f / 20, 0f), delayMillis = 40) }
            cancel()
        }
        rule.waitForIdle()
        assertEquals(3, sent.size)
    }

    // @feature:habits.swipe
    @Test
    fun a_fling_short_of_the_trigger_acts_once_and_one_moved_back_doesnt() {
        show(listOf(read))
        // 60 dp in 50 ms: under the 110 dp, faster than Material's 125 dp a second.
        row().performTouchInput {
            down(center)
            repeat(5) { moveBy(Offset(12.dp.toPx(), 0f), delayMillis = 10) }
            up()
        }
        rule.waitForIdle()
        assertEquals(listOf("check:r1"), sent)
        // Past the trigger, then back under it before it's let go.
        row().performTouchInput {
            down(center)
            repeat(20) { moveBy(Offset(width * 0.45f / 20, 0f), delayMillis = 40) }
            repeat(20) { moveBy(Offset(-width * 0.35f / 20, 0f), delayMillis = 40) }
            advanceEventTime(500)
            up()
        }
        rule.waitForIdle()
        assertEquals(listOf("check:r1"), sent)
    }

    // @feature:habits.swipe
    @Test
    fun the_check_goes_left_when_only_left_marks_done() {
        show(listOf(read), swipes = RowSwipe("select", "complete"))
        row().swipe(-600f)
        rule.waitForIdle()
        assertEquals(listOf("check:r1"), sent)
        row().swipe(600f)
        rule.waitForIdle()
        assertEquals(listOf("check:r1", "skip:r1"), sent)
    }

    // @feature:habits.swipe
    @Test
    fun talkback_offers_both_ways_in_the_rows_words() {
        val done = routine("r2", "Stretch", "build", null, done = true, fraction = 1.0).copy(skipped = false)
        val skipped = routine("r3", "Walk", "build", null, fraction = 0.0).copy(skipped = true)
        val avoid = routine("r4", "Sweets", "avoid", null, fraction = 0.0)
        // Twice a week: "1/2" beside it, but a check-in finishes the day.
        val weekly = routine("r5", "Swim", "build", null, progress = Progress(1.0, 2.0, null))
        show(listOf(read, done, skipped, avoid, weekly))
        assertEquals(listOf("One more", "Skip today"), row(0).actions())
        assertEquals(listOf("Mark as not done", "Skip today"), row(1).actions())
        assertEquals(listOf("Mark as done", "Don't skip today"), row(2).actions())
        // Only Do routines skip a day.
        assertEquals(listOf("Log a slip"), row(3).actions())
        assertEquals(listOf("Mark as done", "Skip today"), row(4).actions())
        row(0).act("One more")
        row(2).act("Don't skip today")
        assertEquals(listOf("check:r1", "skip:r3"), sent)
    }

    // @feature:habits.swipe
    @Test
    fun a_drag_from_the_check_isnt_a_swipe() {
        show(listOf(read))
        // The check sits at the row's start (8 + 8 dp in): a drag from there moves nothing.
        row().swipe(600f, fromDp = 26f)
        rule.waitForIdle()
        assertEquals(emptyList<String>(), sent)
    }

    // @feature:habits.swipe
    @Test
    fun a_boards_row_doesnt_swipe() {
        show(listOf(read), swipe = false)
        row().swipe(600f)
        rule.waitForIdle()
        assertEquals(emptyList<String>(), row().actions())
        assertEquals(0, sent.count { it.startsWith("check") || it.startsWith("skip") })
    }

    // @feature:habits.swipe
    @Test
    fun one_the_user_isnt_in_doesnt_swipe() {
        show(listOf(read.copy(id = "r9", takesPart = false, join = true)))
        row().swipe(600f)
        rule.waitForIdle()
        assertEquals(emptyList<String>(), row().actions())
        assertEquals(0, sent.count { it.startsWith("check") || it.startsWith("skip") })
    }

    private fun capture(name: String, dx: Float) {
        show(listOf(read, routine("r2", "Stretch", "build", null, done = true, fraction = 1.0)))
        row().swipe(dx, letGo = false)
        rule.waitForIdle()
        rule.onNodeWithTag("stage").captureRoboImage("screenshots/$name.png")
    }

    // @feature:habits.swipe
    @Test
    @Config(qualifiers = "w412dp-h200dp-xxhdpi")
    fun swiping() = capture("routine-swipe-light", 200f)

    // @feature:habits.swipe
    @Test
    @Config(qualifiers = "w412dp-h200dp-night-xxhdpi")
    fun armed_skip() = capture("routine-swipe-skip-armed-dark", -700f)
}
