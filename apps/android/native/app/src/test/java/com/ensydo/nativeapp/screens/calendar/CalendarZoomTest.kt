package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pinch
import androidx.compose.ui.test.swipeUp
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.github.takahirom.roborazzi.captureRoboImage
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
import kotlin.math.abs

private fun days() = CalendarDaysModel.parse(JSONObject(CalendarZoomTest::class.java.getResource("/calendar-days.json")!!.readText()))

/** 3 days from the core's sample at 10:00, the hours zoomed by [zoom]. */
@Composable
private fun Zoomed(zoom: CalendarZoom) = EnsydoTheme {
    val model = days()
    CompositionLocalProvider(LocalCalendarZoom provides zoom) {
        CalendarContent(
            rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES },
            monthOf = { ScreenState.Loading },
            range = CalendarRange.ThreeDays,
            now = { java.time.LocalTime.of(10, 0) },
            daysOf = { from -> if (from == null || from == model.from) ScreenState.Ready(model) else ScreenState.Loading },
        )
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
    private val compose = createComposeRule()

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
    fun talkBackZoomsInAndOut() {
        compose.setContent { Zoomed(zoom) }
        compose.waitForIdle()
        val actions = compose.onNode(scroller).fetchSemanticsNode().config[SemanticsActions.CustomActions]
        assertEquals(listOf("Zoom in", "Zoom out"), actions.map { it.label })
        compose.runOnIdle { actions[0].action() }
        compose.waitForIdle()
        assertEquals(HOUR.value * 1.5f, zoom.hour.value, 0.1f)
        compose.runOnIdle { actions[1].action() }
        compose.runOnIdle { actions[1].action() }
        compose.waitForIdle()
        assertEquals(HOUR.value / 1.5f, zoom.hour.value, 0.1f)
        assertEquals(3, kept.size)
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
