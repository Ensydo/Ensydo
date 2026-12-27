package com.ensydo.nativeapp.screens.calendar

import androidx.compose.ui.test.onRoot
import androidx.compose.ui.geometry.Offset
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The calendar's header: the view menu switches the range, a date is gone to and Today comes back. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CalendarNavTest {
    private val compose = composeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, androidx.activity.ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private fun json(name: String) = JSONObject(javaClass.getResource("/$name")!!.readText())
    private val month = CalendarModel.parse(json("calendar-month.json"))
    private val run = CalendarDaysModel.parse(json("calendar-days.json"))

    private val layers = CalendarLayersModel.parse(json("calendar-layers.json"))

    private var range by mutableStateOf(CalendarRange.Month)
    private var anchor by mutableStateOf<String?>("unset")
    private val asked = mutableListOf<String?>()
    private val days = mutableListOf<String>()
    private val shown = mutableListOf<LayerChanges>()

    private fun show(switcher: ViewSwitcher? = null, onPager: @Composable (PagerState) -> Unit = {}) = compose.setContent {
        EnsydoTheme {
            CalendarContent(
                rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES }.also { onPager(it) },
                monthOf = { ScreenState.Ready(month) },
                range = range,
                anchor = anchor.takeIf { it != "unset" },
                onRange = { range = it },
                onAnchor = { anchor = it },
                now = { java.time.LocalTime.of(10, 0) },
                daysOf = { from ->
                    asked += from
                    ScreenState.Ready(run)
                },
                layersOf = { ScreenState.Ready(layers) },
                onLayers = { shown += it },
                onDay = { days += it },
                switcher = switcher,
            )
        }
    }

    // @feature:calendar.views
    @Test
    fun theViewMenuSwitchesTheRange() {
        show()
        compose.onAllNodesWithTag("calendar-month").onFirst().assertExists()
        compose.onNodeWithTag("calendar-view").performClick()
        compose.onNodeWithTag("calendar-view-3day").performClick()
        compose.waitForIdle()
        assertEquals(CalendarRange.ThreeDays, range)
        compose.onAllNodesWithTag("calendar-days").onFirst().assertExists()
        compose.onNodeWithTag("calendar-view").performClick()
        compose.onNodeWithTag("calendar-view-schedule").performClick()
        compose.waitForIdle()
        compose.onAllNodesWithTag("calendar-schedule").onFirst().assertExists()
    }

    // @feature:calendar.go-to-date
    @Test
    fun aDateIsGoneToAndTodayComesBack() {
        range = CalendarRange.Day
        show()
        compose.onNodeWithTag("list-title").performClick()
        compose.onNodeWithTag("calendar-jump").assertExists()
        // December 2026 is shown (today's month): the 23rd.
        compose.onNodeWithTag("calendar-jump-day-2026-12-23").performClick()
        compose.waitForIdle()
        assertEquals("2026-12-23", anchor)
        compose.onNodeWithTag("calendar-today").performClick()
        compose.waitForIdle()
        assertEquals(null, anchor)
    }

    // A slow pull turns the page past a quarter of it, a shorter one goes back (B7IuJ8sg).
    // @feature:calendar.swipe-pages
    @Test
    fun aSlowPullTurnsThePagePastAQuarter() {
        range = CalendarRange.Day
        lateinit var pager: PagerState
        show { pager = it }
        fun pull(part: Float) {
            compose.onRoot().performTouchInput {
                down(Offset(width * 0.8f, height * 0.6f))
                repeat(20) { moveBy(Offset(-width * part / 20, 0f), delayMillis = 40) }
                repeat(10) { moveBy(Offset.Zero, delayMillis = 40) }
                up()
            }
            compose.waitForIdle()
        }
        pull(0.15f)
        assertEquals(CALENDAR_CENTRE, pager.currentPage)
        pull(0.4f)
        assertEquals(CALENDAR_CENTRE + 1, pager.currentPage)
    }

    // @feature:calendar.views
    @Test
    fun aDayTappedInTheMonthOpensIt() {
        show()
        // The days on screen (the pager keeps the months beside it composed, not placed).
        // A day mid-month: the third week's first (found and tapped in one go, as the months beside it may come in between).
        compose.onAllNodes(hasTestTag("calendar-month-day") and inSight)[14].performTouchInput { click(center) }
        compose.waitForIdle()
        assertEquals(listOf(month.weeks[2].days[0].date), days)
    }

    // @feature:calendar.views
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun aMonthsChipsGrowWithTheTextSoNoTitleIsCut() {
        show()
        // The chips drawn (the months beside are composed, not placed).
        val chips = compose.onAllNodesWithTag("calendar-month-item", useUnmergedTree = true).fetchSemanticsNodes()
            .filter { it.size.height > 0 }
        assertTrue(chips.isNotEmpty())
        for (chip in chips) {
            val text = chip.children.single { it.config.getOrNull(SemanticsActions.GetTextLayoutResult) != null }
            val layouts = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
            text.config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts)
            val needs = layouts.single().multiParagraph.height
            assertTrue("a chip ${chip.size.height} px tall cuts its $needs px title", needs <= chip.size.height + 0.5f)
        }
    }

    // @feature:calendar.repeats
    @Test
    fun repeatsAndDeadlinesSayWhatTheyAreWithTheirIcon() {
        show()
        // The month's chips on screen (the pager's pages beside it are composed, not placed; a
        // crowded day folds some into "+n"): a repeat's and a deadline's chip has its icon, which
        // its day says to TalkBack, a task's or event's none.
        val placed = { tag: String ->
            compose.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().filter { it.boundsInRoot.width > 0f }
        }
        val items = month.weeks.flatMap { it.days }.flatMap { it.items }
        val marked = { kind: ItemKind -> kind == ItemKind.Ghost || kind == ItemKind.Deadline }
        val res = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>().resources
        val said = setOf(res.getString(com.ensydo.nativeapp.R.string.deadline), res.getString(com.ensydo.nativeapp.R.string.calendar_repeats))
        var icons = 0
        for (chip in placed("calendar-month-item")) {
            val title = chip.children.firstNotNullOfOrNull { it.config.getOrNull(SemanticsProperties.Text) }?.joinToString { it.text }
            // Only titles of one kind say which kind the chip is.
            val kinds = items.filter { it.title == title }.map { marked(it.kind) }.toSet()
            val icon = chip.children.filter { it.config.getOrNull(SemanticsProperties.TestTag) == "calendar-item-icon" }
            if (kinds.size == 1) assertEquals("$title's icon", if (kinds.single()) 1 else 0, icon.size)
            // The day says it with the title, once: the icon in it is quiet.
            val day = generateSequence(chip.parent) { it.parent }.firstNotNullOfOrNull { it.config.getOrNull(SemanticsProperties.ContentDescription) }?.single().orEmpty()
            for (i in icon) {
                assertTrue("$day says what $title is", said.any { "$title ($it)" in day })
                assertEquals(null, i.config.getOrNull(SemanticsProperties.ContentDescription))
            }
            icons += icon.size
        }
        assertTrue("the sample month shows repeats and deadlines", icons > 0)
        // In the all-day row of a day too.
        range = CalendarRange.Day
        compose.waitForIdle()
        val dayIcons = placed("calendar-item-icon")
        assertTrue(dayIcons.isNotEmpty())
        // There each is read itself.
        for (i in dayIcons) assertTrue(i.config.getOrNull(SemanticsProperties.ContentDescription)?.single() in said)
    }

    // @feature:calendar.views
    @Test
    fun aHostsSwitchTakesTheViewsAndTheMenuKeepsWhatsShown() {
        lateinit var pick: (CalendarRange) -> Unit
        show(ViewSwitcher(listOf(CalendarRange.Week, CalendarRange.Month)) { shown, onPick ->
            pick = onPick
            androidx.compose.material3.Text(shown.tag, androidx.compose.ui.Modifier.testTag("host-switch"))
        })
        val host = compose.onNodeWithTag("host-switch").fetchSemanticsNode().boundsInRoot
        val menu = compose.onNodeWithTag("calendar-view").fetchSemanticsNode().boundsInRoot
        assertTrue("under the header", host.top >= menu.bottom)
        compose.onNodeWithTag("calendar-view").performClick()
        compose.onNodeWithTag("calendar-view-week").assertDoesNotExist()
        compose.onNodeWithTag("calendar-show-completed").performClick()
        assertEquals(listOf(LayerChanges(emptyList(), listOf("completed"))), shown)
        compose.runOnIdle { pick(CalendarRange.Week) }
        compose.waitForIdle()
        assertEquals(CalendarRange.Week, range)
        compose.onAllNodesWithTag("calendar-days").onFirst().assertExists()
    }

    // @feature:calendar.views
    @Test
    fun weekIsOneOfTheViews() {
        show()
        compose.onNodeWithTag("calendar-view").performClick()
        compose.onNodeWithTag("calendar-view-week").performClick()
        compose.waitForIdle()
        assertEquals(CalendarRange.Week, range)
        compose.onAllNodesWithTag("calendar-days").onFirst().assertExists()
    }

    // @feature:calendar.layers
    @Test
    fun theViewMenuShowsOrHidesCompletedAndDeclined() {
        show()
        // The sample hides declined events and shows done tasks.
        compose.onNodeWithTag("calendar-view").performClick()
        compose.onNodeWithTag("calendar-show-completed").performClick()
        // The card stays for the next one.
        compose.onNodeWithTag("calendar-show-declined").performClick()
        compose.waitForIdle()
        assertEquals(
            listOf(LayerChanges(emptyList(), listOf("completed")), LayerChanges(listOf("declined"), emptyList())),
            shown,
        )
    }

    // @feature:calendar.layers
    @Test
    fun whatTheCalendarShowsOpensInTheMenusCard() {
        lateinit var back: androidx.activity.OnBackPressedDispatcher
        show(onPager = { back = androidx.activity.compose.LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher })
        compose.onNodeWithTag("calendar-view").performClick()
        compose.onNodeWithTag("calendar-layers").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("calendar-menu").assertExists()
        compose.onNodeWithTag("calendar-layers-back").assertExists()
        compose.onNodeWithTag("calendar-show-completed").assertDoesNotExist()
        // Back goes to the menu's rows, and again closes it.
        compose.runOnUiThread { back.onBackPressed() }
        compose.waitForIdle()
        compose.onNodeWithTag("calendar-layers-back").assertDoesNotExist()
        compose.onNodeWithTag("calendar-show-completed").assertExists()
        compose.runOnUiThread { back.onBackPressed() }
        compose.waitForIdle()
        compose.onNodeWithTag("calendar-show-completed").assertDoesNotExist()
        assertTrue(shown.isEmpty())
    }
}
