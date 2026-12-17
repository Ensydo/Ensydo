package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.BarModel
import com.ensydo.nativeapp.screens.bar.BarSlotsStore
import com.ensydo.nativeapp.screens.bar.BarViewModel
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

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
            val rows = listOf("inbox" to 0, "today" to 0, "upcoming" to 0, "anytime" to 0, "someday" to 0, "search" to 0, "habits" to 0, "calendar" to 0, "home" to 0, "garden" to 1)
            return JSONObject()
                .put("screen", "bar")
                .put("places", JSONArray(values.map(::choice)))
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

    private fun show(vm: BarViewModel, ui: Chrome) {
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    val scope = rememberCoroutineScope()
                    val bar by vm.state.collectAsState()
                    val model = bar ?: BarModel.START
                    BarLayer(
                        ui = ui,
                        cards = remember { BarCardState(scope) },
                        current = null,
                        barAlpha = 1f,
                        barSink = 0f,
                        onPlace = { _, c -> opened += c },
                        onSearchAgain = {},
                        onNewTask = {},
                        onHoldPick = {},
                        browse = {},
                        search = {},
                        places = model.places,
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
        // Its page lights it (the place the stack's first route shows).
        assertEquals("garden", shownPlace(Route.List("garden"), "in"))
        assertEquals("inbox", shownPlace(Route.List("in"), "in"))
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
}
