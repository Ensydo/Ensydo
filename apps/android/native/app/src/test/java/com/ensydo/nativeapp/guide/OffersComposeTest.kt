package com.ensydo.nativeapp.guide

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.nativeapp.tips.tipTouches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The guide's offers of the first week on a small stand-in for the app: when one shows, where, and what its answers send. */
class OffersComposeTest : NotesComposeTest() {
    private val sent = mutableListOf<JSONObject>()
    private fun events() = sent.map { it.getString("event") + (if (it.has("id")) ":" + it.getString("id") else "") }
    private var offer = """{"id":"routine","taskId":"t1"}"""
    private var left = true
    private val watched = mutableListOf<String>()
    private var open = 0
    private var busy by mutableStateOf(false)
    private var list by mutableStateOf<String?>("l1")
    private var board by mutableStateOf(false)
    private var rowThere by mutableStateOf(true)
    private val did = mutableListOf<String>()

    private val screens = object : ScreenSource {
        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watched += key
            open++
            onChange()
            return AutoCloseable { open-- }
        }

        override fun read(key: String): String = if (left) """{"screen":"offers","left":true,"offer":$offer}""" else """{"screen":"offers"}"""

        override fun send(event: () -> JSONObject) {}
    }

    @Before
    fun attach() {
        Guide.clear()
        Tips.clear()
        Tips.attach { build -> sent += build(); true }
        Tips.answer(emptyList(), allowed = true)
        Guide.attach { true }
        Guide.answer(null)
    }

    @After
    fun detach() {
        Guide.clear()
        Tips.clear()
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    private fun app() = rule.setContent {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).tipTouches()) {
                if (rowThere) Box(Modifier.align(Alignment.CenterStart).padding(start = 16.dp).size(200.dp, 48.dp).guideAnchor(Guide.ROW, "t1").testTag("row").background(c.muted))
                Box(Modifier.align(Alignment.TopStart).padding(8.dp).size(48.dp).testTag("elsewhere"))
                Box(Modifier.align(Alignment.TopEnd).padding(8.dp).size(44.dp).guideAnchor(Guide.VIEW).testTag("view").background(c.muted, CircleShape))
                Box(Modifier.align(Alignment.BottomStart).padding(16.dp).size(56.dp).guideAnchor(Guide.BROWSE).testTag("browse").background(c.muted, CircleShape))
                OfferHost(
                    screens, ready = true, busy = busy, list = { list }, board = { board }, barTop = 90.dp,
                    onCalendar = { did += "calendar" }, onRoutine = { did += "routine:$it" }, onBoard = { did += "board" },
                )
            }
        }
    }

    private fun shows(text: String) {
        await { rule.mainClock.advanceTimeBy(250); count("offer") == 1 }
        rule.onNodeWithTag("offer-text", useUnmergedTree = true).assertTextEquals(text)
    }

    /** Lets [ms] pass, and the core's thread answer. */
    private fun pass(ms: Long) = repeat((ms / 250).toInt()) {
        rule.mainClock.advanceTimeBy(250)
        Thread.sleep(5)
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        rule.waitForIdle()
    }

    private fun tap(tag: String) = rule.onAllNodes(hasTestTag(tag) and inSight)[0].performClick()

    // @feature:onboarding.guide
    @Test
    fun aTaskDoneOftenIsOfferedAsARoutineAtItsRow() {
        app()
        shows("Doing this often? As a routine it keeps a streak.")
        assertEquals("""{"screen":"offers","list":"l1","board":false}""", watched.single())
        val bubble = rule.onNodeWithTag("offer").fetchSemanticsNode().boundsInRoot
        val row = rule.onNodeWithTag("row").fetchSemanticsNode().boundsInRoot
        assertTrue("beside its row: $bubble $row", bubble.bottom <= row.top || bubble.top >= row.bottom)
        tap("offer-go")
        await { count("offer") == 0 }
        assertEquals(listOf("routine:t1"), did)
        assertEquals(listOf("start", "shown:offer-routine", "learned:offer-routine"), events())
    }

    // @feature:onboarding.guide
    @Test
    fun noThanksAnswersItAndATouchElsewhereOnlyPutsItAway() {
        offer = """{"id":"board"}"""
        app()
        shows("This list has sections. Show them as board columns?")
        tap("elsewhere")
        await { count("offer") == 0 }
        assertEquals("not answered", listOf("start", "shown:offer-board"), events())
        // The core counts it as the day's bubble.
        rule.runOnIdle { Tips.answer(emptyList(), allowed = false) }
        pass(6_000)
        assertEquals("not again today", 0, count("offer"))
        // The next day.
        rule.runOnIdle { Tips.answer(emptyList(), allowed = true) }
        shows("This list has sections. Show them as board columns?")
        tap("offer-no")
        await { count("offer") == 0 }
        assertEquals("learned:offer-board", events().last())
        assertEquals(emptyList<String>(), did)
    }

    // @feature:onboarding.guide
    @Test
    fun openCalendarOpensIt() {
        offer = """{"id":"calendar"}"""
        app()
        shows("Tasks with a time are on your Calendar too.")
        tap("offer-go")
        assertEquals(listOf("calendar"), did)
    }

    // @feature:onboarding.guide
    @Test
    fun aBusyInboxIsToldOfListsWithGotItOnly() {
        offer = """{"id":"lists"}"""
        app()
        shows("A busy Inbox? Lists keep things apart.")
        assertEquals(0, count("offer-go"))
        tap("offer-no")
        assertEquals("learned:offer-lists", events().last())
    }

    // @feature:onboarding.guide
    @Test
    fun noneWhileBusyOrItsRowIsAwayOrNoBubbleIsAllowed() {
        busy = true
        app()
        pass(10_000)
        assertEquals(0, count("offer"))
        rule.runOnIdle { busy = false; rowThere = false }
        pass(4_000)
        assertEquals("its row isn't there", 0, count("offer"))
        rule.runOnIdle { rowThere = true; Tips.answer(emptyList(), allowed = false) }
        pass(4_000)
        assertEquals("one bubble a day", 0, count("offer"))
        assertNull(Offers.current)
        assertEquals(listOf("start"), events())
    }

    // @feature:onboarding.guide
    @Test
    fun itGoesWithItsRowAndUnderACard() {
        app()
        shows("Doing this often? As a routine it keeps a streak.")
        rule.runOnIdle { busy = true }
        await { count("offer") == 0 }
        rule.runOnIdle { busy = false }
        await { count("offer") == 1 }
        rule.runOnIdle { rowThere = false }
        await { rule.mainClock.advanceTimeBy(100); Offers.current == null }
        assertEquals("not answered", listOf("start", "shown:offer-routine"), events())
    }

    // @feature:onboarding.guide
    @Test
    fun anotherListOrLayoutIsAskedAbout() {
        list = null
        app()
        await { rule.mainClock.advanceTimeBy(250); watched.size == 1 }
        rule.runOnIdle { list = "l2"; board = true }
        await { rule.mainClock.advanceTimeBy(250); watched.size == 2 }
        assertEquals(listOf("""{"screen":"offers","board":false}""", """{"screen":"offers","list":"l2","board":true}"""), watched)
        // (Let go once its read, on another thread, has come back: that can be after the second is watched.)
        await { open == 1 }
    }

    // @feature:onboarding.guide
    @Test
    fun nothingIsWatchedDuringTheGuideNorOnceNoneIsLeft() {
        Guide.answer(JSONObject().put("beat", Beat.Add.id))
        app()
        pass(7_000)
        assertEquals(emptyList<String>(), watched)
        left = false
        rule.runOnIdle { Guide.answer(null) }
        await { rule.mainClock.advanceTimeBy(250); watched.size == 1 && open == 0 }
        pass(7_000)
        assertEquals("not asked again", 1, watched.size)
    }

    // @feature:onboarding.guide
    @Test
    fun anOfferThisVersionDoesntKnowIsNone() {
        val s = OffersScreen.parse(JSONObject("""{"screen":"offers","left":true,"offer":{"id":"later"}}"""))
        assertEquals(OffersScreen(left = true, offer = null), s)
        assertNull(OffersScreen.parse(JSONObject("""{"screen":"loading"}""")))
    }

    private fun picture(name: String) {
        app()
        shows("Doing this often? As a routine it keeps a streak.")
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }

    // @feature:onboarding.guide
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun offerScreenshot() = picture("offer-routine")

    // @feature:onboarding.guide
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun offerScreenshotDark() = picture("offer-routine-dark")
}
