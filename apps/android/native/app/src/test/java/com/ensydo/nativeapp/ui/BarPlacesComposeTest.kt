package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.BarModel
import com.ensydo.nativeapp.screens.bar.BarSlotsStore
import com.ensydo.nativeapp.screens.bar.BarViewModel
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The bar's four places (feature `views.phone-bar`): what's stored shows and opens; a pick swaps. */
class BarPlacesComposeTest : NotesComposeTest() {
    /** The core's `bar` screen over two lists in an area (bar.rs), for whatever is stored. */
    private class Core : ScreenSource {
        private fun choice(v: String): JSONObject = when (v) {
            "inbox" -> JSONObject().put("value", v).put("kind", "inbox").put("icon", JSONObject().put("kind", "lucide").put("name", "inbox"))
            "search" -> JSONObject().put("value", v).put("kind", "search")
            "habits", "calendar" -> JSONObject().put("value", v).put("kind", "tool")
            "home" -> JSONObject().put("value", v).put("kind", "area").put("name", "Home")
            "garden" -> JSONObject().put("value", v).put("kind", "list").put("name", "Garden").put("color", "green")
                .put("icon", JSONObject().put("kind", "lucide").put("name", "list"))
            else -> JSONObject().put("value", v).put("kind", "view")
        }

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String {
            val slots = JSONObject(key).getJSONArray("slots")
            val stored = (0 until slots.length()).map { slots.getString(it) }
            val values = listOf("inbox", "today", "search", "habits").mapIndexed { i, d -> stored.getOrNull(i) ?: d }
            // A place slid right: the views no place opens; Search slid left: the recent ones, not the one shown.
            val k = JSONObject(key)
            val recent = k.optJSONArray("recent")?.let { a -> (0 until a.length()).map { a.getString(it) } }.orEmpty()
                .filter { it != k.optString("current") }
            val rows = listOf("inbox" to 0, "today" to 0, "upcoming" to 0, "anytime" to 0, "someday" to 0, "search" to 0, "habits" to 0, "calendar" to 0, "home" to 0, "garden" to 1)
            return JSONObject()
                .put("screen", "bar")
                .put("places", JSONArray(values.map(::choice)))
                .put("peek", JSONArray(listOf("upcoming", "anytime", "someday").map(::choice)))
                .put("recent", JSONArray(recent.map(::choice)))
                .put(
                    "choices",
                    JSONArray(
                        rows.map { (v, depth) ->
                            val group = when (v) {
                                "search", "habits", "calendar" -> "tools"
                                "home", "garden" -> "lists"
                                else -> "views"
                            }
                            JSONObject().put("choice", choice(v)).put("group", group).put("depth", depth)
                        },
                    ),
                )
                .toString()
        }

        override fun send(event: () -> JSONObject) = Unit
    }

    private val opened = mutableListOf<BarChoice>()

    private fun show(vm: BarViewModel, ui: Chrome, current: Int? = null, here: Int? = current) {
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    val scope = rememberCoroutineScope()
                    val bar by vm.state.collectAsState()
                    val model = bar ?: BarModel.START
                    BarLayer(
                        ui = ui,
                        cards = remember { BarCardState(scope) },
                        current = current,
                        here = here,
                        barAlpha = 1f,
                        barSink = 0f,
                        onPlace = { _, c -> opened += c },
                        onSearchAgain = {},
                        onNewTask = {},
                        onHoldPick = {},
                        browse = {},
                        search = {},
                        places = model.places,
                        peek = model.peek,
                        recent = model.recent,
                        onStrip = { c -> opened += c },
                    )
                    // The picker the hold opens, by itself (the card's morph is BarLayer's).
                    if (ui.barCard == BarCard.Places) {
                        PlacePicker(model, ui, model.places.getOrNull(ui.slotPicking)) { v ->
                            ui.barCard = null
                            vm.pick(ui.slotPicking, v)
                        }
                    }
                }
            }
        }
    }

    private fun named(name: String) = SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription, listOf(name))

    // @feature:views.phone-bar
    @Test
    fun aStoredListPlaceShowsAndOpensIt() {
        val vm = BarViewModel(Core(), BarSlotsStore.Memory(listOf("garden", "today")))
        show(vm, Chrome())
        await { vm.state.value?.places?.firstOrNull()?.value == "garden" }
        rule.onNodeWithTag("nav-slot-0").assert(named("Garden")).performClick()
        rule.onNodeWithTag("nav-slot-1").assert(named("Today"))
        rule.onNodeWithTag("nav-search").assert(named("Search"))
        rule.onNodeWithTag("nav-slot-3").assert(named("Routines"))
        assertEquals(listOf("garden"), opened.map { it.value })
        assertEquals(Route.List("garden"), barRoute(opened.single()))
        // Its page lights it (the place the view on screen is).
        assertEquals("garden", shownPlace(Route.List("garden"), "in"))
        assertEquals("inbox", shownPlace(Route.List("in"), "in"))
    }

    /** What a tap beside the hold menu does, for TalkBack (eTJgNVCf). */
    // @feature:views.phone-bar
    @Test
    fun theScrimSaysThatItCloses() {
        val ui = Chrome().apply { holdMenu = true }
        show(BarViewModel(Core(), BarSlotsStore.Memory(emptyList())), ui)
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
    fun aPlaceOfTheBarStartsTheStackAndAnyOtherViewGoesOnTop() {
        val bar = listOf(BarChoice("inbox", ChoiceKind.Inbox), BarChoice("today", ChoiceKind.View), BarChoice("garden", ChoiceKind.List))
        val nav = Nav(Route.Today)
        nav.pick(Route.List("shed"), bar, "in")
        nav.pick(Route.Calendar, bar, "in")
        nav.pick(Route.Upcoming, bar, "in")
        assertEquals(listOf(Route.Today, Route.List("shed"), Route.Calendar, Route.Upcoming), nav.stack.value)
        nav.pick(Route.List("garden"), bar, "in")
        assertEquals(listOf<Route>(Route.List("garden")), nav.stack.value)
        nav.pick(Route.Area("a1"), bar, "in")
        // The Inbox's list is the Inbox.
        nav.pick(Route.List("in"), bar, "in")
        assertEquals(listOf<Route>(Route.Inbox), nav.stack.value)
        // Not in this bar: on top as any other.
        nav.start(Route.Today)
        nav.pick(Route.Inbox, bar.drop(1), "in")
        assertEquals(listOf(Route.Today, Route.Inbox), nav.stack.value)
    }

    // TalkBack says which place is shown, not only the lit capsule.
    // @feature:views.phone-bar
    @Test
    fun thePlaceShownIsSelected() {
        show(BarViewModel(Core(), BarSlotsStore.Memory()), Chrome(), current = 1)
        rule.onNodeWithTag("nav-slot-1").assertIsSelected()
        rule.onNodeWithTag("nav-slot-0").assertIsNotSelected()
        rule.onNodeWithTag("nav-browse").assertIsNotSelected().assert(named("Browse"))
    }

    // @feature:views.phone-bar
    @Test
    fun aPickSwapsWithThePlaceThatHeldIt() {
        val store = BarSlotsStore.Memory()
        val vm = BarViewModel(Core(), store)
        val ui = Chrome()
        show(vm, ui)
        await { vm.state.value != null }
        // The fourth place held: its picker, Routines lit; Today picked swaps the two.
        ui.slotPicking = 3
        ui.barCard = BarCard.Places
        rule.onNodeWithTag("place-picker").assertExists()
        // The model came on another thread: its places may not be drawn yet (NOXUAxWV).
        await { rule.onAllNodesWithTag("slot-pick:today").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("slot-pick:today").performClick()
        await { vm.state.value?.places?.getOrNull(3)?.value == "today" }
        rule.onNodeWithTag("nav-slot-1").assert(named("Routines"))
        rule.onNodeWithTag("nav-slot-3").assert(named("Today"))
        await { store.slots.isNotEmpty() }
        assertEquals(listOf("inbox", "habits", "search", "today"), store.slots)
        // An area too: it opens its page.
        ui.slotPicking = 0
        ui.barCard = BarCard.Places
        rule.onNodeWithTag("slot-pick:home").performScrollTo().performClick()
        await { vm.state.value?.places?.firstOrNull()?.value == "home" }
        rule.onNodeWithTag("nav-slot-0").assert(named("Home")).performClick()
        assertEquals(Route.Area("home"), barRoute(opened.last()))
    }

    /** Slides [from] sideways by [dx] px, then lets go over the strip's cell for [value]. */
    private fun slideOnto(from: String, dx: Float, value: String) {
        rule.onNodeWithTag(from).performTouchInput {
            down(center)
            moveBy(Offset(dx, 0f))
            moveBy(Offset(dx, 0f))
        }
        rule.waitForIdle()
        val origin = rule.onNodeWithTag(from).fetchSemanticsNode().boundsInRoot.topLeft
        val cell = rule.onNodeWithTag("nav-strip-$value").assertExists().fetchSemanticsNode().boundsInRoot.center
        rule.onNodeWithTag(from).performTouchInput {
            moveTo(cell - origin)
            up()
        }
        rule.waitForIdle()
    }

    // Today tapped with Search open over it: the card closes and Today stays, not Upcoming (B7IuJ8sg).
    // @feature:views.phone-bar-today-again
    @Test
    fun aPlaceTappedUnderAnOpenCardOnlyClosesIt() {
        val ui = Chrome()
        show(BarViewModel(Core(), BarSlotsStore.Memory()), ui, current = 2, here = 1)
        ui.barCard = BarCard.Search
        rule.waitForIdle()
        rule.onNodeWithTag("nav-slot-1").performClick()
        assertEquals(null, ui.barCard)
        assertEquals(emptyList<BarChoice>(), opened)
        // Tapped on its own page, it's the page's to say what Again does; another place opens.
        rule.onNodeWithTag("nav-slot-1").performClick()
        ui.barCard = BarCard.Search
        rule.waitForIdle()
        rule.onNodeWithTag("nav-slot-0").performClick()
        assertEquals(listOf("today", "inbox"), opened.map { it.value })
    }

    // Held, slid over a choice and let go beside them: the picker closes, nothing's picked (B7IuJ8sg).
    // @feature:views.phone-bar-hold-place
    @Test
    fun aHeldPlaceSlidPastTheChoicesPicksNothing() {
        val ui = Chrome()
        val vm = BarViewModel(Core(), BarSlotsStore.Memory())
        show(vm, ui)
        await { vm.state.value != null }
        val slot = rule.onNodeWithTag("nav-slot-1")
        slot.performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(500)
        await { ui.barCard == BarCard.Places }
        val at = slot.fetchSemanticsNode().boundsInRoot
        val row = rule.onNodeWithTag("slot-pick:anytime").fetchSemanticsNode().boundsInRoot
        slot.performTouchInput { moveTo(row.center - at.topLeft) }
        assertEquals("slot-pick:anytime", ui.picks.lit)
        slot.performTouchInput {
            moveTo(Offset(row.center.x, at.top - 100f) - at.topLeft)
            up()
        }
        rule.waitForIdle()
        assertEquals(null, ui.barCard)
        assertEquals("today", vm.state.value?.places?.getOrNull(1)?.value)
    }

    // The finger resting at the picker's bottom edge brings the rest of the places in (N9Q2ikU0).
    // @feature:views.phone-bar-edge-scroll
    @Test
    @Config(qualifiers = "w412dp-h560dp-xxhdpi")
    fun aFingerAtThePickersEdgeScrollsIt() {
        val ui = Chrome()
        val vm = BarViewModel(Core(), BarSlotsStore.Memory())
        show(vm, ui)
        await { vm.state.value != null }
        val slot = rule.onNodeWithTag("nav-slot-1")
        slot.performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(500)
        await { ui.barCard == BarCard.Places }
        val at = slot.fetchSemanticsNode().boundsInRoot
        val picker = rule.onNodeWithTag("place-picker").fetchSemanticsNode().boundsInRoot
        slot.performTouchInput { moveTo(Offset(picker.center.x, picker.bottom - 60f) - at.topLeft) }
        val first = ui.picks.lit
        rule.mainClock.advanceTimeBy(4000)
        rule.waitForIdle()
        assertEquals("slot-pick:garden", ui.picks.lit)
        assertTrue(first != ui.picks.lit)
        slot.performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(null, ui.picks.finger)
    }

    // A finger that only trembles while the picker opens leaves it open: its rows ride past the finger
    // on their way up (B7IuJ8sg).
    // @feature:views.phone-bar-hold-place
    @Test
    fun aTremblingHoldLeavesThePickerOpen() {
        val ui = Chrome()
        val vm = BarViewModel(Core(), BarSlotsStore.Memory())
        show(vm, ui)
        await { vm.state.value != null }
        val slot = rule.onNodeWithTag("nav-slot-1")
        slot.performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(500)
        await { ui.barCard == BarCard.Places }
        // (The picker stands still here: a row under the finger for a moment stands in for the ride.)
        ui.picks.rects["riding"] = slot.fetchSemanticsNode().boundsInRoot
        slot.performTouchInput { moveBy(Offset(2f, 0f)) }
        assertEquals("riding", ui.picks.lit)
        ui.picks.rects.remove("riding")
        slot.performTouchInput { moveBy(Offset(-2f, 0f)) }
        slot.performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(BarCard.Places, ui.barCard)
    }

    // TalkBack's double-tap and hold opens the picker too (B7IuJ8sg).
    // @feature:views.phone-bar-hold-place
    @Test
    fun talkBackOpensAPlacesPicker() {
        val ui = Chrome()
        show(BarViewModel(Core(), BarSlotsStore.Memory()), ui)
        rule.onNodeWithTag("nav-slot-1").performSemanticsAction(SemanticsActions.OnLongClick)
        assertEquals(BarCard.Places, ui.barCard)
        assertEquals(1, ui.slotPicking)
    }

    // @feature:views.phone-bar
    @Test
    fun aPlaceSlidRightOffersTheViewsNoPlaceOpens() {
        val vm = BarViewModel(Core(), BarSlotsStore.Memory())
        show(vm, Chrome())
        await { vm.state.value?.peek?.isNotEmpty() == true }
        slideOnto("nav-slot-1", 30f, "anytime")
        assertEquals(listOf("anytime"), opened.map { it.value })
        // Let go, the strip is gone and the places are back.
        rule.onNodeWithTag("nav-strip-anytime").assertDoesNotExist()
        rule.onNodeWithTag("nav-slot-1").assert(named("Today"))
    }

    // @feature:views.phone-bar
    @Test
    fun searchSlidLeftOffersThePlacesOpenedLast() {
        val store = BarSlotsStore.Memory()
        val vm = BarViewModel(Core(), store)
        show(vm, Chrome())
        await { vm.state.value != null }
        vm.shown("garden")
        vm.shown("today")
        await { vm.state.value?.recent?.map { it.value } == listOf("garden") }
        await { store.recent == listOf("today", "garden") }
        slideOnto("nav-search", -30f, "garden")
        assertEquals(listOf("garden"), opened.map { it.value })
        // Slid right, Search offers nothing (the web's Go to): no strip.
        rule.onNodeWithTag("nav-search").performTouchInput {
            down(center)
            moveBy(Offset(30f, 0f))
            moveBy(Offset(30f, 0f))
        }
        rule.waitForIdle()
        rule.onNodeWithTag("nav-strip-upcoming").assertDoesNotExist()
        rule.onNodeWithTag("nav-search").performTouchInput { up() }
    }

    // @feature:views.phone-bar
    @Test
    fun browseSlidLeftOffersTheListsSectionsAndScrollsToOne() {
        val ui = Chrome()
        val gone = mutableListOf<String>()
        val keys = (1..6).map { "s$it" }
        ui.barSections = BarSections(keys.map { BarChoice(it, ChoiceKind.Section, if (it == "s6") null else "Part $it") }) { gone += it }
        show(BarViewModel(Core(), BarSlotsStore.Memory()), ui)
        rule.onNodeWithTag("nav-browse").assertExists()
        // The list's last four, next to Browse; let go on one, the list scrolls to it.
        slideOnto("nav-browse", -30f, "s4")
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
        show(BarViewModel(Core(), BarSlotsStore.Memory()), ui)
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
    fun searchHeldThenSlidLeftStillOffersThePlacesOpenedLast() {
        val ui = Chrome()
        val vm = BarViewModel(Core(), BarSlotsStore.Memory())
        show(vm, ui)
        await { vm.state.value != null }
        vm.shown("garden")
        vm.shown("today")
        await { vm.state.value?.recent?.map { it.value } == listOf("garden") }
        rule.onNodeWithTag("nav-search").performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(600)
        rule.waitForIdle()
        assertEquals(BarCard.Places, ui.barCard)
        rule.onNodeWithTag("nav-search").performTouchInput {
            moveBy(Offset(-30f, 0f))
            moveBy(Offset(-30f, 0f))
        }
        rule.waitForIdle()
        assertEquals(null, ui.barCard)
        rule.onNodeWithTag("nav-strip-garden").assertExists()
        rule.onNodeWithTag("nav-search").performTouchInput { up() }
    }
}
