package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import org.junit.Assert.assertEquals
import org.junit.Test

/** The bar's places (feature `views.phone-bar`): what they open and light, Browse held, Browse slid left. */
class BarPlacesComposeTest : NotesComposeTest() {
    private val opened = mutableListOf<BarChoice>()
    private val picked = mutableListOf<String>()

    /** The bar with a Browse of one row a finger can pick; the card opens with [Chrome.barCard], as in the app. */
    private fun show(ui: Chrome, current: Int? = null, here: Int? = current) {
        ui.onPick = { picked += it }
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    val scope = rememberCoroutineScope()
                    val cards = remember { BarCardState(scope) }
                    LaunchedEffect(ui.barCard) { ui.barCard?.let(cards::open) ?: cards.close() }
                    BarLayer(
                        ui = ui,
                        cards = cards,
                        current = current,
                        here = here,
                        barAlpha = 1f,
                        barSink = 0f,
                        onPlace = { opened += it },
                        onNewTask = {},
                        onHoldPick = {},
                        browse = {
                            Column(Modifier.fillMaxWidth().height(400.dp)) {
                                Box(Modifier.testTag("row").fillMaxWidth().height(60.dp).pickable(ui.picks, "row"))
                            }
                        },
                    )
                }
            }
        }
    }

    private fun named(name: String) = SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription, listOf(name))

    // @feature:views.phone-bar
    @Test
    fun aPlaceTappedOpensItsPageAndItsPageLightsIt() {
        show(Chrome())
        for ((i, name) in listOf("Inbox", "Today", "Upcoming", "Routines").withIndex()) rule.onNodeWithTag("nav-slot-$i").assert(named(name)).performClick()
        assertEquals(listOf(Route.Inbox, Route.Today, Route.Upcoming, Route.Routines), opened.map { barRoute(it) })
        assertEquals(BAR_PLACES.map { it.value }, opened.map { litPlace(barRoute(it)!!, "in") })
        assertEquals("inbox", litPlace(Route.List("in"), "in"))
    }

    /** The places opened last and the favourites open lists and areas too. */
    // @feature:views.phone-bar
    @Test
    fun aListAndAnAreaArePlacesByTheirPages() {
        assertEquals(Route.List("garden"), barRoute(BarChoice("garden", ChoiceKind.List, "Garden")))
        assertEquals("garden", shownPlace(Route.List("garden"), "in"))
        assertEquals(Route.Area("home"), barRoute(BarChoice("home", ChoiceKind.Area, "Home")))
        assertEquals("home", shownPlace(Route.Area("home"), "in"))
    }

    /** What a tap beside the hold menu does, for TalkBack (eTJgNVCf). */
    // @feature:views.phone-bar
    @Test
    fun theScrimSaysThatItCloses() {
        val ui = Chrome().apply { holdMenu = true }
        show(ui)
        rule.onNode(named("Close menu")).performSemanticsAction(SemanticsActions.OnClick)
        rule.runOnIdle { assertEquals(false, ui.holdMenu) }
    }

    // @feature:views.saved-filters
    @Test
    fun aSavedFilterIsAPlaceByItsPage() {
        assertEquals(Route.Filter("f1"), barRoute(BarChoice("filter:f1", ChoiceKind.Filter, "This week")))
        assertEquals("filter:f1", shownPlace(Route.Filter("f1"), "in"))
        assertEquals("filter:f1", recentPlace(Route.Filter("f1"), "in"))
    }

    // @feature:views.phone-bar
    // @feature:views.url-links
    @Test
    fun everyViewPickedGoesOnTopAndGoingToAndFroPilesNothingUp() {
        val nav = Nav(Route.Today)
        nav.pick(Route.List("shed"), "in")
        nav.pick(Route.Upcoming, "in")
        assertEquals(listOf(Route.Today, Route.List("shed"), Route.Upcoming), nav.stack.value)
        // The Inbox's list is the Inbox.
        nav.pick(Route.List("in"), "in")
        repeat(20) {
            nav.pick(Route.Today, "in")
            nav.pick(Route.Inbox, "in")
        }
        assertEquals(listOf(Route.List("shed"), Route.Upcoming, Route.Today, Route.Inbox), nav.stack.value)
        nav.back()
        assertEquals(Route.Today, nav.current)
    }

    // TalkBack says which place is shown, not only the lit capsule.
    // @feature:views.phone-bar
    @Test
    fun thePlaceShownIsSelected() {
        show(Chrome(), current = 1)
        rule.onNodeWithTag("nav-slot-1").assertIsSelected()
        rule.onNodeWithTag("nav-slot-0").assertIsNotSelected()
        rule.onNodeWithTag("nav-browse").assertIsNotSelected().assert(named("Browse"))
    }

    /** Slides Browse left, then lets go over the strip's cell for [value]. */
    private fun slideOnto(value: String) {
        val browse = rule.onNodeWithTag("nav-browse")
        browse.performTouchInput {
            down(center)
            moveBy(Offset(-30f, 0f))
            moveBy(Offset(-30f, 0f))
        }
        rule.waitForIdle()
        val origin = browse.fetchSemanticsNode().boundsInRoot.topLeft
        val cell = rule.onNodeWithTag("nav-strip-$value").assertExists().fetchSemanticsNode().boundsInRoot.center
        browse.performTouchInput {
            moveTo(cell - origin)
            up()
        }
        rule.waitForIdle()
    }

    // Today tapped with Browse open over it: the card closes and Today stays (B7IuJ8sg).
    // @feature:views.phone-bar
    @Test
    fun aPlaceTappedUnderAnOpenCardOnlyClosesIt() {
        val ui = Chrome()
        show(ui, current = 4, here = 1)
        ui.barCard = BarCard.Browse
        rule.waitForIdle()
        tapPlace(1)
        assertEquals(null, ui.barCard)
        assertEquals(emptyList<BarChoice>(), opened)
        // Tapped on its own page, it's the page's to say what Again does; another place opens.
        tapPlace(1)
        ui.barCard = BarCard.Browse
        rule.waitForIdle()
        tapPlace(0)
        assertEquals(listOf("today", "inbox"), opened.map { it.value })
    }

    /** As TalkBack taps it: Browse covers the bar for a finger. */
    private fun tapPlace(i: Int) {
        rule.onNodeWithTag("nav-slot-$i").performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
    }

    /** Browse held until its sheet stands. */
    private fun holdBrowse(ui: Chrome) {
        rule.onNodeWithTag("nav-browse").performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(500)
        await { ui.barCard == BarCard.Browse }
        rule.mainClock.advanceTimeBy(1000)
        rule.waitForIdle()
    }

    /** Where the row's middle is for a finger that went down on Browse, moved by [dy]. */
    private fun rowFromBrowse(dy: Float = 0f): Offset {
        val at = rule.onNodeWithTag("nav-browse").fetchSemanticsNode().boundsInRoot.topLeft
        return rule.onNodeWithTag("row").fetchSemanticsNode().boundsInRoot.center + Offset(0f, dy) - at
    }

    // @feature:views.phone-bar
    @Test
    fun browseHeldAndSlidOntoARowPicksIt() {
        val ui = Chrome()
        show(ui)
        holdBrowse(ui)
        val row = rowFromBrowse()
        rule.onNodeWithTag("nav-browse").performTouchInput { moveTo(row) }
        assertEquals("row", ui.picks.lit)
        rule.onNodeWithTag("nav-browse").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("row"), picked)
        assertEquals(null, ui.picks.finger)
    }

    // Slid over a row and let go beside them: nothing's picked (B7IuJ8sg).
    // @feature:views.phone-bar
    @Test
    fun browseHeldAndSlidPastItsRowsPicksNothing() {
        val ui = Chrome()
        show(ui)
        holdBrowse(ui)
        val row = rowFromBrowse()
        val past = rowFromBrowse(dy = 300f)
        rule.onNodeWithTag("nav-browse").performTouchInput { moveTo(row) }
        assertEquals("row", ui.picks.lit)
        rule.onNodeWithTag("nav-browse").performTouchInput {
            moveTo(past)
            up()
        }
        rule.waitForIdle()
        assertEquals(emptyList<String>(), picked)
    }

    // A finger that only trembles while Browse opens leaves it open: its rows ride past the finger
    // on their way up (B7IuJ8sg).
    // @feature:views.phone-bar
    @Test
    fun aTremblingHoldLeavesBrowseOpen() {
        val ui = Chrome()
        show(ui)
        holdBrowse(ui)
        // (A row under the finger for a moment stands in for the ride.)
        val button = rule.onNodeWithTag("nav-browse")
        ui.picks.rects["riding"] = button.fetchSemanticsNode().boundsInRoot
        button.performTouchInput { moveBy(Offset(2f, 0f)) }
        assertEquals("the bar guards what's under it", null, ui.picks.lit)
        button.performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(BarCard.Browse, ui.barCard)
        assertEquals(emptyList<String>(), picked)
    }

    // @feature:views.phone-bar
    @Test
    fun browseSlidLeftOffersTheListsSectionsAndScrollsToOne() {
        val ui = Chrome()
        val gone = mutableListOf<String>()
        val keys = (1..6).map { "s$it" }
        ui.barSections = BarSections(keys.map { BarChoice(it, ChoiceKind.Section, if (it == "s6") null else "Part $it") }) { gone += it }
        show(ui)
        rule.onNodeWithTag("nav-browse").assertExists()
        // The list's last four, next to Browse; let go on one, the list scrolls to it.
        slideOnto("s4")
        assertEquals(listOf("s4"), gone)
        assertEquals(emptyList<BarChoice>(), opened)
        rule.onNodeWithTag("nav-strip-s4").assertDoesNotExist()
    }

    // @feature:views.phone-bar
    @Test
    fun browsesStripScrollsTheEarlierSectionsInWhileTheFingerRestsAtItsEnd() {
        val ui = Chrome()
        val gone = mutableListOf<String>()
        ui.barSections = BarSections((1..6).map { BarChoice("s$it", ChoiceKind.Section, "Part $it") }) { gone += it }
        show(ui)
        rule.onNodeWithTag("nav-browse").performTouchInput {
            down(center)
            moveBy(Offset(-30f, 0f))
            moveBy(Offset(-30f, 0f))
        }
        rule.waitForIdle()
        rule.onNodeWithTag("nav-strip-s2").assertDoesNotExist()
        val origin = rule.onNodeWithTag("nav-browse").fetchSemanticsNode().boundsInRoot.topLeft
        val far = rule.onNodeWithTag("nav-strip-s3").fetchSemanticsNode().boundsInRoot.center
        rule.onNodeWithTag("nav-browse").performTouchInput { moveTo(far - origin) }
        // (Resting there: one more section each time, until the first is in sight.)
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(500)
        rule.waitForIdle()
        rule.onNodeWithTag("nav-strip-s2").assertExists()
        rule.onNodeWithTag("nav-strip-s1").assertDoesNotExist()
        rule.mainClock.advanceTimeBy(500)
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(500)
        rule.waitForIdle()
        rule.onNodeWithTag("nav-strip-s1").assertExists()
        rule.onNodeWithTag("nav-strip-s6").assertDoesNotExist()
        rule.onNodeWithTag("nav-browse").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("s1"), gone)
    }

    // @feature:views.phone-bar
    @Test
    fun browseHeldThenSlidLeftStillOffersTheListsSections() {
        val ui = Chrome()
        ui.barSections = BarSections(listOf(BarChoice("s1", ChoiceKind.Section, "Part 1"))) {}
        show(ui)
        holdBrowse(ui)
        rule.onNodeWithTag("nav-browse").performTouchInput {
            moveBy(Offset(-30f, 0f))
            moveBy(Offset(-30f, 0f))
        }
        rule.waitForIdle()
        assertEquals(null, ui.barCard)
        rule.onNodeWithTag("nav-strip-s1").assertExists()
        rule.onNodeWithTag("nav-browse").performTouchInput { up() }
    }
}
