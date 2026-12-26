package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pinch
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.CalendarSpot
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.abs

private fun days() = CalendarDaysModel.parse(JSONObject(CalendarZoomTest::class.java.getResource("/calendar-days.json")!!.readText()))

/** 3 days from the core's sample at 10:00, the hours zoomed by [zoom], [height] tall; a held block let go to [onMove]. */
@Composable
private fun Zoomed(
    zoom: CalendarZoom,
    pager: PagerState = rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES },
    height: Dp? = null,
    onMove: (String, String, Int?) -> Unit = { _, _, _ -> },
    onAdd: (CalendarSpot) -> Unit = {},
) = EnsydoTheme {
    val model = days()
    CompositionLocalProvider(LocalCalendarZoom provides zoom) {
        Box(if (height != null) Modifier.height(height) else Modifier) {
            CalendarContent(
                pager,
                monthOf = { ScreenState.Loading },
                range = CalendarRange.ThreeDays,
                now = { java.time.LocalTime.of(10, 0) },
                daysOf = { from -> if (from == null || from == model.from) ScreenState.Ready(model) else ScreenState.Loading },
                onMove = onMove,
                onAdd = onAdd,
            )
        }
    }
}

/**
 * The hours pinched closer or apart (the web's `pinchZoom`): around the fingers, from all 24 hours
 * on screen to [ZOOM_MAX], kept once the pinch ends; one finger still scrolls; TalkBack zooms with
 * its actions.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CalendarZoomTest {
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

    private val kept = mutableListOf<Float>()
    private val zoom = CalendarZoom { kept += it }

    private fun nowY() = compose.onNodeWithTag("calendar-now").fetchSemanticsNode().boundsInRoot.top

    private val scroller = SemanticsMatcher("the hours' scroller") { SemanticsProperties.VerticalScrollAxisRange in it.config }

    // @feature:calendar.pinch-zoom
    @Test
    fun twoFingersZoomAroundThemAndTheZoomIsKept() {
        compose.setContent { Zoomed(zoom) }
        compose.waitForIdle()
        val before = nowY()
        // Apart, around the now line (10:00): the hours grow, 10:00 stays under the fingers.
        val top = compose.onNode(scroller).fetchSemanticsNode().boundsInRoot.top
        compose.onNode(scroller).performTouchInput {
            val c = Offset(centerX, before - top)
            pinch(c - Offset(0f, 40f), c - Offset(0f, 200f), c + Offset(0f, 40f), c + Offset(0f, 200f))
        }
        compose.waitForIdle()
        assertTrue("${zoom.hour}", zoom.hour.value > HOUR.value * 2)
        assertTrue("now moved from $before to ${nowY()}", abs(nowY() - before) < 12f)
        assertEquals(listOf(zoom.hour.value), kept)
        // Together, far: down to all 24 hours on screen, not less.
        compose.onNode(scroller).performTouchInput {
            pinch(center - Offset(0f, 400f), center - Offset(0f, 5f), center + Offset(0f, 400f), center + Offset(0f, 5f))
        }
        compose.onNode(scroller).performTouchInput {
            pinch(center - Offset(0f, 400f), center - Offset(0f, 5f), center + Offset(0f, 400f), center + Offset(0f, 5f))
        }
        compose.waitForIdle()
        assertEquals(zoom.min, zoom.hour.value, 0.1f)
        assertTrue(zoom.min > 10f)
    }

    // @feature:calendar.pinch-zoom
    @Test
    fun theFingersKeepTheirHourWhenTheAppLaysOutBeforeItDrawsTheTallerHours() {
        // Android lays the app out before it takes each touch, so the hours can be laid out at
        // their new height before they're drawn taller (bFgljmnr): the hour stays under the
        // fingers all the same.
        compose.setContent { Zoomed(zoom) }
        compose.waitForIdle()
        val before = nowY()
        val top = compose.onNode(scroller).fetchSemanticsNode().boundsInRoot.top
        val c = Offset(compose.onNode(scroller).fetchSemanticsNode().size.width / 2f, before - top)
        compose.mainClock.autoAdvance = false
        compose.onNode(scroller).performTouchInput {
            down(0, c - Offset(0f, 40f))
            down(1, c + Offset(0f, 40f))
        }
        // Each step one touch, no frame between them.
        for (i in 1..8) {
            compose.onNode(scroller).performTouchInput {
                moveTo(0, c - Offset(0f, 40f + 20f * i), delayMillis = 0)
                moveTo(1, c + Offset(0f, 40f + 20f * i), delayMillis = 0)
            }
        }
        compose.onNode(scroller).performTouchInput {
            up(0)
            up(1)
        }
        compose.mainClock.autoAdvance = true
        compose.waitForIdle()
        assertTrue("${zoom.hour}", zoom.hour.value > HOUR.value * 2)
        assertTrue("now moved from $before to ${nowY()}", abs(nowY() - before) < 12f)
    }

    // @feature:calendar.pinch-zoom
    @Test
    fun oneFingerStillScrolls() {
        compose.setContent { Zoomed(zoom) }
        compose.waitForIdle()
        val before = nowY()
        compose.onNode(scroller).performTouchInput { swipeUp() }
        compose.waitForIdle()
        assertTrue(nowY() < before)
        assertEquals(HOUR, zoom.hour)
        assertTrue(kept.isEmpty())
    }

    // @feature:calendar.pinch-zoom
    @Test
    fun aPinchSidewaysLeavesThePageWhereItIs() {
        lateinit var pager: PagerState
        compose.setContent {
            pager = rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES }
            Zoomed(zoom, pager)
        }
        compose.waitForIdle()
        compose.onNode(scroller).performTouchInput {
            pinch(center - Offset(20f, 0f), center - Offset(300f, 0f), center + Offset(20f, 0f), center + Offset(60f, 0f))
        }
        compose.waitForIdle()
        assertEquals(CALENDAR_CENTRE, pager.currentPage)
        assertEquals(0f, pager.currentPageOffsetFraction, 0.001f)
    }

    // @feature:calendar.pinch-zoom
    @Test
    fun aSecondFingerCancelsABlocksDrag() {
        val moves = mutableListOf<Triple<String, String, Int?>>()
        compose.setContent { Zoomed(zoom, onMove = { id, d, m -> moves += Triple(id, d, m) }) }
        compose.waitForIdle()
        val block = compose.onAllNodes(hasTestTag("calendar-block") and hasText("Release")).onFirst()
        val hour = with(compose.density) { HOUR.toPx() }
        block.performTouchInput {
            down(0, Offset(width / 2f, height / 4f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            moveBy(0, Offset(0f, hour / 2))
            // A second finger: a pinch now, the block isn't moved.
            down(1, Offset(width / 2f, height / 4f + hour))
            moveBy(0, Offset(0f, -hour / 2))
            moveBy(1, Offset(0f, hour))
            up(1)
            moveBy(0, Offset(0f, hour))
            up(0)
        }
        compose.waitForIdle()
        assertEquals(emptyList<Triple<String, String, Int?>>(), moves)
    }

    // @feature:calendar.pinch-zoom
    @Test
    fun aPinchAtTheMostLeavesTheScrollAlone() {
        val most = CalendarZoom(ZOOM_MAX)
        var height by mutableStateOf<Dp?>(null)
        compose.setContent { Zoomed(most, height = height) }
        compose.waitForIdle()
        // Apart at the most: nothing grows.
        compose.onNode(scroller).performTouchInput {
            pinch(center - Offset(0f, 40f), center - Offset(0f, 300f), center + Offset(0f, 40f), center + Offset(0f, 300f))
        }
        compose.waitForIdle()
        assertEquals(ZOOM_MAX, most.hour.value, 0.01f)
        compose.onNode(scroller).performTouchInput { swipeUp() }
        compose.waitForIdle()
        fun scrolled() = compose.onNode(scroller).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()
        val after = scrolled()
        assertTrue(after > 0f)
        // Laid out again (the window's height changes): the scroll stays where the finger left it.
        height = 700.dp
        compose.waitForIdle()
        assertEquals(after, scrolled(), 1f)
    }

    // @feature:calendar.pinch-zoom
    @Test
    fun talkBackZoomsInAndOut() {
        compose.setContent { Zoomed(zoom) }
        compose.waitForIdle()
        // On the hour labels: nodes TalkBack focuses (the scroller isn't one).
        val label = compose.onAllNodes(hasTestTag("calendar-hour-label"), useUnmergedTree = true).fetchSemanticsNodes().first()
        assertTrue(label.talkBackFocuses())
        val actions = label.config[SemanticsActions.CustomActions]
        // (After them, a new task at this hour on each day shown: PlusDragComposeTest.)
        assertEquals(listOf("Zoom in", "Zoom out"), actions.map { it.label }.take(2))
        compose.runOnIdle { actions[0].action() }
        compose.waitForIdle()
        assertEquals(HOUR.value * 1.5f, zoom.hour.value, 0.1f)
        compose.runOnIdle { actions[1].action() }
        compose.runOnIdle { actions[1].action() }
        compose.waitForIdle()
        assertEquals(HOUR.value / 1.5f, zoom.hour.value, 0.1f)
        assertEquals(3, kept.size)
    }

    /**
     * The grid composed again (here by a new onAdd; in the app by whatever composes it during a
     * scroll) keeps its hour labels' TalkBack actions as they were, rather than making them anew
     * (each a string looked up for every day) and handing every label new semantics to work out:
     * that was most of a slow scroll's frames. They still add with the newest onAdd.
     */
    // @feature:calendar.pinch-zoom
    @Test
    fun theHourLabelsActionsOutliveTheGridComposingAgain() {
        val added = mutableListOf<Pair<Int, CalendarSpot>>()
        var round by mutableIntStateOf(0)
        compose.setContent {
            val now = round
            Zoomed(zoom, onAdd = { added.add(now to it) })
        }
        compose.waitForIdle()
        fun actions() = compose.onAllNodes(hasTestTag("calendar-hour-label"), useUnmergedTree = true).fetchSemanticsNodes()
            .map { it.config[SemanticsActions.CustomActions] }
        val before = actions()
        compose.runOnIdle { round = 1 }
        compose.waitForIdle()
        val after = actions()
        assertEquals(before.size, after.size)
        before.zip(after).forEach { (b, a) -> assertSame(b, a) }
        // The 9 o'clock label's last action: a new task at 9:00 on the last day, through the newest onAdd.
        val add = after[8].last()
        assertTrue(add.label, add.label.startsWith("Add a task at 9"))
        compose.runOnIdle { add.action() }
        assertEquals(listOf(1 to CalendarSpot(days().days.last().date, 9 * 60)), added)
    }
}

/** The hours zoomed in and out, in app/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CalendarZoomScreenshotTest {
    // @feature:calendar.pinch-zoom
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun zoomedOut() = captureRoboImage("screenshots/calendar-zoom-out-light.png") { Zoomed(CalendarZoom(1f)) }

    // @feature:calendar.pinch-zoom
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun zoomedIn() = captureRoboImage("screenshots/calendar-zoom-in-dark.png") { Zoomed(CalendarZoom(ZOOM_MAX)) }
}
