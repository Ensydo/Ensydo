package com.ensydo.nativeapp.screens.today

import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.sampleTodayRoutines
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** Today's routines as circles (the new navigation, j8hF0ROI): what each tap does, and what stands there without any. */
class RoutineCirclesTest : NotesComposeTest() {
    private val did = mutableListOf<String>()
    private val taps = RoutineTaps(check = { did += "check ${it.id}" }, open = { did += "open $it" }, add = { did += "new" })
    private var model by mutableStateOf(sampleTodayWithRoutines)

    private fun show(circles: Boolean = true, none: NoneDue = NoneDue.Hidden) = rule.setContent {
        EnsydoTheme {
            TodayContent(
                ScreenState.Ready(model), Chrome(), rememberLazyListState(), {}, { _, _ -> }, taps,
                onAllRoutines = if (circles) ({ did += "all" }) else null,
                noneDue = none,
                onCloseHint = { did += "close" },
            )
        }
    }

    // @feature:habits.today-strip
    @Test
    fun aCircleChecksInItsNameAndAHoldOpenTheDetails() {
        show()
        rule.onAllNodesWithTag("routine-circle").onFirst().performClick()
        rule.onAllNodesWithTag("routine-circle").onFirst().performTouchInput { longClick() }
        rule.onAllNodesWithTag("routine-circle-name").onFirst().performTouchInput { down(center); up() }
        rule.onNodeWithTag("routines-all").performClick()
        rule.onNodeWithTag("routine-circle-new").performClick()
        assertEquals(listOf("check r1", "open r1", "open r1", "all", "new"), did)
    }

    /** Its name is a tap area of the circle's own for a finger, not a second button without a name (eTJgNVCf). */
    // @feature:habits.today-strip
    @Test
    fun aCircleIsOneButtonForTalkBack() {
        show()
        val names = rule.onAllNodesWithTag("routine-circle-name").fetchSemanticsNodes()
        assertTrue(names.isNotEmpty())
        for (n in names) assertTrue(SemanticsActions.OnClick !in n.config)
    }

    // @feature:habits.today-strip
    @Test
    fun aTickedCircleStaysInItsPlace() {
        show()
        val left = { rule.onAllNodesWithTag("routine-circle").fetchSemanticsNodes().map { it.boundsInRoot.left } }
        val before = left()
        // The core puts the done one last.
        val (first, rest) = sampleTodayRoutines.first() to sampleTodayRoutines.drop(1)
        model = model.copy(routines = rest + first.copy(done = true, fraction = 1.0))
        rule.waitForIdle()
        assertEquals(before, left())
        rule.onAllNodesWithTag("routine-circle").onFirst().performClick()
        assertEquals(listOf("check r1"), did)
        // Another set of routines comes in the core's order.
        assertEquals(listOf("r2"), steady(listOf("r1", "r2"), sampleTodayRoutines.filter { it.id == "r2" }).map { it.id })
    }

    // @feature:habits.today-strip
    @Test
    fun withoutRoutinesTheHintSaysWhatTheyAreAndCloses() {
        model = sampleToday
        show(none = NoneDue.Hint)
        rule.onNodeWithText("Read, stretch, take vitamins: small things you tick every day.").assertIsDisplayed()
        rule.onNodeWithTag("routine-circle-new").performClick()
        rule.onNodeWithTag("routine-hint-close").performClick()
        assertEquals(listOf("new", "close"), did)
    }

    @Test
    fun noneDueTodaySaysSoWithoutAWayToCloseIt() {
        model = sampleToday
        show(none = NoneDue.Today)
        rule.onNodeWithText("Nothing due today").assertIsDisplayed()
        rule.onNodeWithTag("routine-hint-close").assertDoesNotExist()
    }

    @Test
    fun withTheSwitchOffTheyAreRows() {
        show(circles = false, none = NoneDue.Hint)
        rule.onNodeWithTag("routine-circles").assertDoesNotExist()
        rule.onNode(hasTestTag("habits-heading") and inSight).assertIsDisplayed()
        assertEquals(sampleTodayRoutines.size, rule.onAllNodesWithTag("list-habit").fetchSemanticsNodes().size)
    }

    @Test
    fun whatNoneDueSaysFollowsTheRoutinesAndTheClosedHint() {
        assertEquals(NoneDue.Hidden, noneDue(null, false))
        assertEquals(NoneDue.Hidden, noneDue(0, null))
        assertEquals(NoneDue.Hint, noneDue(0, false))
        assertEquals(NoneDue.Hidden, noneDue(0, true))
        assertEquals(NoneDue.Today, noneDue(2, true))
    }

    @Test
    fun circlesThatDontFitShowTheLastOneCutInHalf() {
        val pitch = circlePitch(412.dp, 9, 78.dp, 90.dp)
        assertTrue(pitch > 78.dp)
        assertEquals(4.5f, (412.dp - 8.dp) / pitch, 0.01f)
    }

    @Test
    fun circlesThatFitShareTheWidthUpToTheWidest() {
        assertEquals(90.dp, circlePitch(412.dp, 2, 78.dp, 90.dp))
        val five = circlePitch(412.dp, 5, 78.dp, 90.dp)
        assertTrue("$five", five > 78.dp && five < 90.dp)
        assertEquals("up to the row's inset", (412 - 8).toFloat(), 8 + five.value * 5 - 6, 0.01f)
    }

    /** The circles are one item: the headings after them are found where they are. */
    @Test
    fun theHeadingsCountTheBlockAsOneItem() {
        val first = sampleToday.groups.first().key
        val without = todayHeadings(sampleToday, routinesFolded = true, now = 0L).getValue(first)
        assertEquals(without + 1, todayHeadings(sampleTodayWithRoutines, routinesFolded = true, now = 0L)[first])
        val none = todayHeadings(sampleToday, routinesFolded = true, now = 0L, noneDue = true)
        assertEquals(without + 1, none[first])
        assertEquals(without, none["routines"])
    }

    /** The room above the routines' heading and above the one after them is every other section's (MGk4MvrT). */
    // @feature:habits.today-strip
    @Config(qualifiers = "w412dp-h1200dp")
    @Test
    fun theRoutinesStandAsFarFromTheSectionsRoundThemAsThoseFromEachOther() {
        // Overdue goes above the routines, the lists below.
        model = model.copy(options = model.options.copy(view = model.options.view.copy(overdue = "top")))
        show()
        assertTrue("a group stands above the routines", model.aboveRoutines > 0)
        val circles = rule.onNodeWithTag("routine-circles").getUnclippedBoundsInRoot()
        val groups = model.groups.map { it.key to rule.onAllNodes(hasTestTag("section-${it.key}") and inSight) }
            .mapNotNull { (k, n) -> n.fetchSemanticsNodes().firstOrNull()?.let { k to with(rule.density) { it.boundsInRoot.top.toDp() } } }
        fun task(id: String) = rule.onNodeWithTag("task-$id").getUnclippedBoundsInRoot()
        val above = groups.last { it.second < circles.top }.first
        val last = model.groups.first { it.key == above }.rows.last()
        val (inbox, next) = groups.filter { it.second > circles.bottom }.let { it[0] to it[1] }
        val usual = next.second - task(model.groups.first { it.key == inbox.first }.rows.last().id).bottom
        assertEquals("above", usual.value, (circles.top - task(last.id).bottom).value, 1f)
        assertEquals("below", usual.value, (inbox.second - circles.bottom).value, 1f)
    }
}
