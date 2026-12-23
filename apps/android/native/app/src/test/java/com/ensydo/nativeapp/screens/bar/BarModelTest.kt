package com.ensydo.nativeapp.screens.bar

import com.ensydo.nativeapp.ui.ListGlyph
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import com.ensydo.nativeapp.core.ScreenSource
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The bar's places and their picker, as the core's `bar` screen has them (bar.rs). */
@RunWith(RobolectricTestRunner::class)
class BarModelTest {
    private val json = """
        {"screen":"bar",
         "places":[
           {"value":"garden","kind":"list","name":"Garden","icon":{"kind":"lucide","name":"list"},"color":"green"},
           {"value":"today","kind":"view","name":null,"icon":null,"color":null},
           {"value":"search","kind":"search","name":null,"icon":null,"color":null},
           {"value":"habits","kind":"tool","name":null,"icon":null,"color":null}],
         "choices":[
           {"choice":{"value":"inbox","kind":"inbox","name":null,"icon":{"kind":"lucide","name":"inbox"},"color":null},"heading":null,"group":"views","depth":0},
           {"choice":{"value":"today","kind":"view","name":null,"icon":null,"color":null},"heading":null,"group":"views","depth":0},
           {"choice":{"value":"search","kind":"search","name":null,"icon":null,"color":null},"heading":null,"group":"tools","depth":0},
           {"choice":{"value":"home","kind":"area","name":"Home","icon":null,"color":null},"heading":null,"group":"lists","depth":0},
           {"choice":{"value":"garden","kind":"list","name":"Garden","icon":{"kind":"emoji","emoji":"🌱"},"color":"green"},"heading":null,"group":"lists","depth":1},
           {"choice":null,"heading":{"name":null,"shared":true},"group":"lists","depth":0},
           {"choice":{"value":"trip","kind":"list","name":"Trip","icon":{"kind":"lucide","name":"list"},"color":null},"heading":null,"group":"lists","depth":1}]}
    """.trimIndent()

    // @feature:views.phone-bar
    @Test
    fun parsesThePlacesAndThePickersRowsInTheCoresOrder() {
        val m = BarModel.parse(JSONObject(json))
        assertEquals(listOf("garden", "today", "search", "habits"), m.places.map { it.value })
        assertEquals(listOf(ChoiceKind.List, ChoiceKind.View, ChoiceKind.Search, ChoiceKind.Tool), m.places.map { it.kind })
        assertEquals("Garden", m.places[0].name)
        assertEquals("green", m.places[0].color)
        assertNull(m.places[1].name)
        assertNull(m.places[1].icon)
        assertEquals(listOf("views", "views", "tools", "lists", "lists", "lists", "lists"), m.choices.map { it.group })
        assertEquals(listOf(0, 0, 0, 0, 1, 0, 1), m.choices.map { it.depth })
        val head = m.choices[5]
        assertNull(head.choice)
        assertEquals(BarHeading(null, true), head.heading)
        assertEquals(ChoiceKind.Area, m.choices[3].choice?.kind)
        assertEquals(ListGlyph.Emoji("🌱"), m.choices[4].choice?.icon)
    }

    // @feature:views.phone-bar
    @Test
    fun aPickSwapsWithThePlaceThatHeldIt() {
        val places = listOf("inbox", "today", "search", "habits")
        assertEquals(listOf("inbox", "habits", "search", "today"), BarModel.withSlot(places, 3, "today"))
        assertEquals(listOf("garden", "today", "search", "habits"), BarModel.withSlot(places, 0, "garden"))
        assertEquals(places, BarModel.withSlot(places, 9, "garden"))
    }

    // @feature:views.browse-favourites
    @Test
    fun aFavouriteIsAddedChangedSwappedAndTakenOut() {
        val stored = listOf("a", "gone", "b")
        assertEquals(listOf("a", "gone", "b", "c"), BarModel.withFavourite(stored, null, "c"))
        assertEquals("once", stored, BarModel.withFavourite(stored, null, "b"))
        assertEquals(listOf("c", "gone", "b"), BarModel.withFavourite(stored, "a", "c"))
        assertEquals("the two swap", listOf("b", "gone", "a"), BarModel.withFavourite(stored, "a", "b"))
        assertEquals(listOf("gone", "b"), BarModel.withFavourite(stored, "a", null))
        assertEquals(stored, BarModel.withFavourite(stored, "a", "a"))
    }

    // @feature:views.browse-favourites
    @Test
    fun aFavouriteIsStoredAndTheBarReKeysWithIt() {
        val store = BarSlotsStore.Memory(favourites = listOf("garden"))
        val source = Fake()
        val vm = BarViewModel(source, store)
        runBlocking { withTimeout(5_000) { vm.state.first { it != null } } }
        vm.favourite(null, "trip")
        runBlocking { withTimeout(5_000) { while (store.favourites.size < 2 || !source.keys.last().contains("trip")) delay(5) } }
        assertEquals(listOf("garden", "trip"), store.favourites)
        assertTrue(source.keys.last().contains("\"favourites\":[\"garden\",\"trip\"]"))
        assertEquals("the bar's places stay", emptyList<String>(), store.slots)
    }

    // @feature:views.phone-bar
    @Test
    fun theKeyCarriesTheStoredPlacesAndWhatTheAppOpens() {
        val key = JSONObject(BarModel.key(listOf("garden", "today")))
        assertEquals("bar", key.getString("screen"))
        assertEquals(JSONArray(listOf("garden", "today")).toString(), key.getJSONArray("slots").toString())
        assertEquals(JSONArray(listOf("habits", "calendar", "filter")).toString(), key.getJSONArray("opens").toString())
    }

    // @feature:views.phone-bar
    @Test
    fun theStoreReadsWhatItWrote() {
        assertEquals(listOf("a", "search"), BarSlotsStore.read(BarSlotsStore.write(listOf("a", "search"))))
        assertEquals(emptyList<String>(), BarSlotsStore.read("not json"))
        assertEquals(emptyList<String>(), BarSlotsStore.read(null))
    }

    private class Fake : ScreenSource {
        val keys = java.util.concurrent.CopyOnWriteArrayList<String>()

        /** The core hasn't answered for a new key yet: only the first key reads. */
        @Volatile
        var slow = false

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            keys += key
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? {
            if (slow && key != keys.first()) return null
            val slots = JSONObject(key).getJSONArray("slots")
            val values = (0 until slots.length()).map { slots.getString(it) }.ifEmpty { listOf("inbox", "today", "search", "habits") }
            val places = JSONArray(values.map { v -> JSONObject().put("value", v).put("kind", if (v == "search") "search" else "view") })
            return JSONObject().put("screen", "bar").put("places", places).put("choices", JSONArray()).toString()
        }

        override fun send(event: () -> JSONObject) = Unit
    }

    // @feature:views.phone-bar
    @Test
    fun aPickIsStoredSwappedAndTheBarReKeysWithIt() {
        val store = BarSlotsStore.Memory()
        val source = Fake()
        val vm = BarViewModel(source, store)
        runBlocking { withTimeout(5_000) { vm.state.first { it != null } } }
        vm.pick(2, "today")
        val next = runBlocking { withTimeout(5_000) { vm.state.first { it?.places?.get(2)?.value == "today" } } }
        assertEquals(listOf("inbox", "search", "today", "habits"), next?.places?.map { it.value })
        runBlocking { withTimeout(5_000) { while (store.slots.isEmpty()) delay(5) } }
        assertEquals(listOf("inbox", "search", "today", "habits"), store.slots)
        assertTrue(source.keys.last().contains("\"slots\":[\"inbox\",\"search\",\"today\",\"habits\"]"))
    }

    // @feature:views.phone-bar
    @Test
    fun aSecondPickBeforeTheCoreAnswersStartsFromTheFirst() {
        val store = BarSlotsStore.Memory()
        val source = Fake().apply { slow = true }
        val vm = BarViewModel(source, store)
        runBlocking { withTimeout(5_000) { vm.state.first { it != null } } }
        vm.pick(3, "today")
        vm.pick(0, "search")
        val want = listOf("search", "habits", "inbox", "today")
        assertEquals(want, vm.slots.value)
        runBlocking { withTimeout(5_000) { while (store.slots != want) delay(5) } }
    }

    // @feature:views.phone-bar
    @Test
    fun todaysPlaceCycledIsDrawnAsUpcoming() {
        val places = BarModel.START.places
        assertEquals(places, com.ensydo.nativeapp.ui.drawnPlaces(places, cycled = false))
        assertEquals(listOf("inbox", "upcoming", "search", "habits"), com.ensydo.nativeapp.ui.drawnPlaces(places, cycled = true).map { it.value })
    }

    @Test
    fun theRecentPlacesPutTheOneOpenedFirstAndKeepFour() {
        assertEquals(listOf("a"), BarModel.remember(emptyList(), "a"))
        assertEquals(listOf("b", "a"), BarModel.remember(listOf("a"), "b"))
        assertEquals(listOf("a", "c", "b"), BarModel.remember(listOf("c", "a", "b"), "a"))
        assertEquals(listOf("e", "a", "b", "c"), BarModel.remember(listOf("a", "b", "c", "d"), "e"))
    }

    @Test
    fun theKeyCarriesTheRecentPlacesAndTheOneShownOnlyWhenThereAreSome() {
        assertEquals(false, JSONObject(BarModel.key(emptyList())).has("recent"))
        val k = JSONObject(BarModel.key(listOf("inbox"), listOf("today", "garden"), "today"))
        assertEquals("[\"today\",\"garden\"]", k.getJSONArray("recent").toString())
        assertEquals("today", k.getString("current"))
    }

    @Test
    fun parsesThePeekAndRecentPlaces() {
        val json = JSONObject(
            """{"places":[],"choices":[],"peek":[{"value":"anytime","kind":"view"}],""" +
                """"recent":[{"value":"garden","kind":"list","name":"Garden"}]}""",
        )
        val m = BarModel.parse(json)
        assertEquals(listOf("anytime"), m.peek.map { it.value })
        assertEquals(ChoiceKind.List, m.recent.single().kind)
        // A model from before them has none.
        assertEquals(emptyList<BarChoice>(), BarModel.parse(JSONObject("""{"places":[],"choices":[]}""")).recent)
    }
}
