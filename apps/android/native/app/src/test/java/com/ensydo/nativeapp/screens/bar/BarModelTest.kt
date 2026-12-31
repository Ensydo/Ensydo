package com.ensydo.nativeapp.screens.bar

import com.ensydo.nativeapp.ui.ListGlyph
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import com.ensydo.nativeapp.core.ScreenSource
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The places there are to pick, the ones opened last and the favourites, as the core's `bar` screen has them (bar.rs). */
@RunWith(RobolectricTestRunner::class)
class BarModelTest {
    private val json = """
        {"screen":"bar",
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
    fun parsesThePickersRowsInTheCoresOrder() {
        val m = BarModel.parse(JSONObject(json))
        assertEquals(listOf(ChoiceKind.Inbox, ChoiceKind.View, ChoiceKind.Search, ChoiceKind.Area, ChoiceKind.List, null, ChoiceKind.List), m.choices.map { it.choice?.kind })
        assertEquals("Garden", m.choices[4].choice?.name)
        assertEquals("green", m.choices[4].choice?.color)
        assertNull(m.choices[1].choice?.name)
        assertNull(m.choices[1].choice?.icon)
        assertEquals(listOf("views", "views", "tools", "lists", "lists", "lists", "lists"), m.choices.map { it.group })
        assertEquals(listOf(0, 0, 0, 0, 1, 0, 1), m.choices.map { it.depth })
        val head = m.choices[5]
        assertNull(head.choice)
        assertEquals(BarHeading(null, true), head.heading)
        assertEquals(ListGlyph.Emoji("🌱"), m.choices[4].choice?.icon)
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
        val store = BarStore.Memory(favourites = listOf("garden"))
        val source = Fake()
        val vm = BarViewModel(source, store)
        runBlocking { withTimeout(5_000) { vm.state.first { it != null } } }
        vm.favourite(null, "trip")
        runBlocking { withTimeout(5_000) { while (store.favourites.size < 2 || !source.keys.last().contains("trip")) delay(5) } }
        assertEquals(listOf("garden", "trip"), store.favourites)
        assertTrue(source.keys.last().contains("\"favourites\":[\"garden\",\"trip\"]"))
        assertEquals("the recent places stay", emptyList<String>(), store.recent)
    }

    // @feature:views.phone-bar
    @Test
    fun theKeyCarriesWhatTheAppOpens() {
        val key = JSONObject(BarModel.key())
        assertEquals("bar", key.getString("screen"))
        assertEquals(JSONArray(listOf("habits", "calendar", "filter")).toString(), key.getJSONArray("opens").toString())
    }

    // @feature:views.phone-bar
    @Test
    fun theStoreReadsWhatItWrote() {
        assertEquals(listOf("a", "search"), BarStore.read(BarStore.write(listOf("a", "search"))))
        assertEquals(emptyList<String>(), BarStore.read("not json"))
        assertEquals(emptyList<String>(), BarStore.read(null))
    }

    private class Fake : ScreenSource {
        val keys = java.util.concurrent.CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            keys += key
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String {
            return JSONObject().put("screen", "bar").put("choices", JSONArray()).toString()
        }

        override fun send(event: () -> JSONObject) = Unit
    }

    // @feature:views.phone-bar
    @Test
    fun thePlacesShownAreStoredNewestFirstAndTheBarReKeysWithThem() {
        val store = BarStore.Memory(favourites = listOf("trip"))
        val source = Fake()
        val vm = BarViewModel(source, store)
        runBlocking { withTimeout(5_000) { vm.state.first { it != null } } }
        vm.shown("garden")
        vm.shown("today")
        // (Both: for a moment a key can have the new list with the place shown before.)
        val want = JSONArray(listOf("today", "garden")).toString() to "today"
        val last = { JSONObject(source.keys.last()).let { it.optJSONArray("recent")?.toString() to it.optString("current") } }
        runBlocking { withTimeout(5_000) { while (store.recent.size < 2 || last() != want) delay(5) } }
        assertEquals(listOf("today", "garden"), store.recent)
        assertEquals(want, last())
        assertEquals("the favourites stay", listOf("trip"), store.favourites)
    }

    /** The place shown while the stored ones are still being read stays the newest: the read's own word doesn't put the one before it on top again. */
    // @feature:views.phone-bar
    @Test
    fun aPlaceShownAsTheStoredOnesArriveStaysTheNewest() {
        val rounds = List(3_000) { n ->
            val read = java.util.concurrent.CountDownLatch(1)
            // (Already first among the stored ones, too: then nothing changes as it's shown.)
            val kept = BarStore.Memory(recent = if (n % 2 == 0) emptyList() else listOf("today", "garden"))
            val store = object : BarStore by kept {
                override fun loadRecent() = kept.recent.also { read.countDown() }
            }
            val source = Fake()
            val vm = BarViewModel(source, store)
            vm.shown("garden")
            assertTrue("round $n: read", read.await(5, java.util.concurrent.TimeUnit.SECONDS))
            repeat(n % 200) { Thread.onSpinWait() }
            vm.shown("today")
            val newest = { source.keys.lastOrNull()?.let { JSONObject(it).optJSONArray("recent")?.optString(0) } to kept.recent.firstOrNull() }
            runBlocking { withTimeoutOrNull(5_000) { while (newest() != "today" to "today") delay(1) } }
            newest to kept
        }
        // Every round has come to rest by now.
        rounds.forEachIndexed { n, (newest, kept) -> assertEquals("round $n: shown and stored", "today" to "today", newest()) }
        // And the stored ones are all still there.
        rounds.forEachIndexed { n, (_, kept) -> if (n % 2 == 1) assertEquals("round $n: stored", listOf("today", "garden"), kept.recent) }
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
        assertEquals(false, JSONObject(BarModel.key()).has("recent"))
        val k = JSONObject(BarModel.key(listOf("today", "garden"), "today"))
        assertEquals("[\"today\",\"garden\"]", k.getJSONArray("recent").toString())
        assertEquals("today", k.getString("current"))
    }

    @Test
    fun parsesTheRecentPlaces() {
        val json = JSONObject(
            """{"choices":[],"recent":[{"value":"garden","kind":"list","name":"Garden"}]}""",
        )
        val m = BarModel.parse(json)
        assertEquals(ChoiceKind.List, m.recent.single().kind)
        // A model from before them has none.
        assertEquals(emptyList<BarChoice>(), BarModel.parse(JSONObject("""{"choices":[]}""")).recent)
    }
}
