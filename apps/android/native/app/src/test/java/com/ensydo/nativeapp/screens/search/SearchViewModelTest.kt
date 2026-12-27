package com.ensydo.nativeapp.screens.search

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.shared.Vault
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import javax.crypto.KeyGenerator
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import com.ensydo.nativeapp.ui.ListGlyph
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Typing shows the new text's screen and hides the old one once the new results are in. */
@RunWith(RobolectricTestRunner::class)
class SearchViewModelTest {
    /** Screens as the hub keeps them: a model per query once "computed", and what's shown. */
    private class Fake : ScreenSource {
        val models = ConcurrentHashMap<String, String>()
        val watching = CopyOnWriteArrayList<String>()
        val changes = ConcurrentHashMap<String, () -> Unit>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watching.add(key)
            changes[key] = onChange
            onChange()
            return AutoCloseable { watching.remove(key) }
        }

        override fun read(key: String): String? = models[key]

        override fun send(event: () -> JSONObject) = Unit

        fun compute(query: String, filters: String = "[]") {
            val key = SearchViewModel.keyOf(query)
            models[key] = """{"screen":"search","query":${JSONObject.quote(query)},"tasks":[],"hiddenTasks":0,"lists":[],"tags":[],"hiddenTags":0,"filters":$filters,"recent":${query.isEmpty()}}"""
            changes[key]?.invoke()
        }
    }

    private fun SearchViewModel.next(want: (ScreenState<SearchModel>) -> Boolean) =
        runBlocking { withTimeout(5_000) { state.first(want) } }

    private fun ScreenState<SearchModel>.query() = (this as? ScreenState.Ready)?.model?.query

    private fun waitFor(what: () -> Boolean) = runBlocking { withTimeout(5_000) { while (!what()) kotlinx.coroutines.delay(5) } }

    // @feature:search.search
    @Test
    fun typingKeepsTheResultsUntilTheNewTextsAreIn() {
        val core = Fake()
        val vm = SearchViewModel(core)
        // Nobody holds it: nothing is searched.
        Thread.sleep(50)
        assertTrue(core.watching.isEmpty())

        vm.hold()
        core.compute("")
        assertEquals("", vm.next { it.query() == "" }.query())

        vm.type("m")
        waitFor { SearchViewModel.keyOf("m") in core.watching }
        // Still computing "m": "" stays shown, and so do its results.
        assertTrue(SearchViewModel.keyOf("") in core.watching)
        assertEquals("", vm.state.value.query())

        // A letter more before "m" came: "m" goes unread, "mi" replaces it.
        vm.type("mi")
        waitFor { SearchViewModel.keyOf("m") !in core.watching && SearchViewModel.keyOf("mi") in core.watching }
        core.compute("mi")
        assertEquals("mi", vm.next { it.query() == "mi" }.query())
        waitFor { SearchViewModel.keyOf("") !in core.watching }
        assertEquals(listOf(SearchViewModel.keyOf("mi")), core.watching.toList())

        // Let go: no search screen stays shown.
        vm.release()
        waitFor { core.watching.isEmpty() }
    }

    // @feature:search.by-meaning
    @Test
    fun theTasksRelatedByMeaningGoIntoTheSearchsKey() {
        val core = Fake()
        val asked = CopyOnWriteArrayList<String>()
        val hits = """[{"id":"m","row":{},"key":"a0"}]"""
        val related = object : RelatedSource {
            override fun related(text: String): String? = hits.also { asked += text }

            override fun searchable() = true
        }
        val vm = SearchViewModel(core, related = related)
        vm.hold()
        // Under three letters nothing is asked by meaning.
        vm.type("mi")
        waitFor { SearchViewModel.keyOf("mi") in core.watching }
        // Three or more: asked once typing stops, and the key carries what it found.
        vm.type("milk")
        waitFor { SearchViewModel.keyOf("milk", related = hits) in core.watching }
        assertEquals(listOf("milk"), asked.toList())
        assertFalse(SearchViewModel.keyOf("milk") in core.watching)
        vm.release()
        waitFor { core.watching.isEmpty() }
    }

    // @feature:search.by-meaning
    @Test
    fun withoutAModelTheSearchDoesNotWaitForIt() {
        val core = Fake()
        val vm = SearchViewModel(core)
        vm.hold()
        vm.type("milk")
        waitFor { SearchViewModel.keyOf("milk") in core.watching }
        assertEquals(SearchViewModel.keyOf("milk"), SearchViewModel.keyOf("milk", related = "[]"))
        vm.release()
    }

    // @feature:search.filters
    @Test
    fun aPickedFilterIsAChipInPlaceOfWhatWasTyped() {
        val core = Fake()
        val vm = SearchViewModel(core)
        vm.hold()
        vm.type("passport #tr")
        waitFor { SearchViewModel.keyOf("passport #tr") in core.watching }

        val travel = FilterOption(FilterKind.Tag, "#travel", "travel")
        assertEquals("passport ", vm.pick(travel))
        assertEquals(listOf(travel), vm.filters.value)
        // The chip's token is a finished word, before the words.
        waitFor { SearchViewModel.keyOf("#travel passport ") in core.watching }

        // Picked again: still one chip.
        vm.type("")
        vm.pick(travel)
        assertEquals(listOf(travel), vm.filters.value)
        val done = FilterOption(FilterKind.Status, "is:done", "done")
        vm.type("is:d")
        assertEquals("", vm.pick(done))
        waitFor { SearchViewModel.keyOf("#travel is:done ") in core.watching }

        vm.unpick(travel)
        assertEquals(listOf(done), vm.filters.value)
        waitFor { SearchViewModel.keyOf("is:done ") in core.watching }

        // A new search starts with none.
        vm.clear()
        assertEquals(emptyList<FilterOption>(), vm.filters.value)
        waitFor { SearchViewModel.keyOf("") in core.watching }
        vm.release()
    }

    // @feature:search.filters
    @Test
    fun aSuggestedFilterReplacesOnlyItsWords() {
        val core = Fake()
        val vm = SearchViewModel(core)
        vm.hold()
        val lisbon = FilterOption(FilterKind.List, "in:l1", "Trip to Lisbon")
        vm.type("pack  trip to")
        assertEquals("pack ", vm.pick(lisbon, Suggestion(lisbon, listOf("trip", "to"))))
        assertEquals(listOf(lisbon), vm.filters.value)
        waitFor { SearchViewModel.keyOf("in:l1 pack ") in core.watching }
        val trip = Suggestion(lisbon, listOf("trip"))
        vm.type("trip")
        assertEquals("", vm.pick(lisbon, trip))
        // Tapped twice, or after more was typed: only its words go.
        vm.type("pack ")
        assertEquals("pack ", vm.pick(lisbon, trip))
        vm.type("trip passport")
        assertEquals("passport", vm.pick(lisbon, trip))
        vm.release()
    }

    // The page of a kind asks for all its filters; the words typed stay, whatever comes of it.
    // @feature:search.filters
    @Test
    fun browsingAKindLeavesTheWords() {
        val core = Fake()
        val vm = SearchViewModel(core)
        vm.hold()
        vm.type("passport")
        vm.browse(FilterKind.Tag)
        waitFor { SearchViewModel.keyOf("passport #") in core.watching }
        assertEquals("passport", vm.query)
        vm.browse(null)
        waitFor { SearchViewModel.keyOf("passport") in core.watching }
        vm.browse(FilterKind.Tag)
        assertEquals("passport", vm.pick(FilterOption(FilterKind.Tag, "#travel", "travel")))
        waitFor { SearchViewModel.keyOf("#travel passport") in core.watching }
        // A code left unfinished goes, one that's a filter stays.
        val milk = FilterOption(FilterKind.List, "in:l1", "Trip")
        vm.clear()
        vm.type("milk in:")
        vm.browse(FilterKind.List)
        assertEquals("milk ", vm.pick(milk))
        vm.clear()
        vm.type("is:done")
        vm.browse(FilterKind.List)
        waitFor { SearchViewModel.keyOf("is:done in:") in core.watching }
        core.compute("is:done in:", """[{"kind":"status","token":"is:done","name":"done","you":false}]""")
        waitFor { (vm.state.value as? ScreenState.Ready)?.model?.let { it.query == "is:done in:" && it.filters.size == 1 } == true }
        assertEquals("is:done", vm.pick(milk))
        vm.clear()
        vm.pick(FilterOption(FilterKind.Tag, "#travel", "travel"))
        // Typing goes on with the search.
        vm.browse(FilterKind.List)
        vm.type("passports")
        waitFor { SearchViewModel.keyOf("#travel passports") in core.watching }
        vm.release()
    }

    // @feature:search.recent
    @Test
    fun aSearchRunIsKeptAndRunsAgain() {
        val saved = java.util.concurrent.atomic.AtomicReference<List<RecentSearch>>()
        val old = RecentSearch(emptyList(), "dentist")
        val store = object : SearchStore {
            override fun load() = listOf(old)

            override fun save(searches: List<RecentSearch>) = saved.set(searches)
        }
        val vm = SearchViewModel(Fake(), store)
        waitFor { vm.recent.value == listOf(old) }

        // Nothing typed: nothing kept.
        vm.remember()
        assertEquals(listOf(old), vm.recent.value)

        val travel = FilterOption(FilterKind.Tag, "#travel", "travel")
        vm.type("#tr")
        vm.pick(travel)
        vm.type("passport ")
        vm.remember()
        val run = RecentSearch(listOf(travel), "passport")
        assertEquals(listOf(run, old), vm.recent.value)
        waitFor { saved.get() == listOf(run, old) }

        // Run again: it moves to the front, once.
        vm.clear()
        vm.restore(old)
        assertEquals("dentist", vm.query)
        assertEquals(emptyList<FilterOption>(), vm.filters.value)
        vm.remember()
        assertEquals(listOf(old, run), vm.recent.value)

        // At most five.
        for (i in 1..6) {
            vm.type("q$i")
            vm.remember()
        }
        assertEquals(listOf("q6", "q5", "q4", "q3", "q2"), vm.recent.value.map { it.words })

        vm.restore(run)
        assertEquals(listOf(travel), vm.filters.value)
        assertEquals("passport", vm.query)
    }

    /** A list's icon isn't kept with a search: picked again from the offer, it's the same search. */
    // @feature:search.recent
    @Test
    fun aSearchInAListIsKeptOnceWithAndWithoutItsIcon() {
        val vm = SearchViewModel(Fake())
        val plain = FilterOption(FilterKind.List, "in:l1", "Trip")
        repeat(2) {
            vm.clear()
            vm.pick(plain.copy(mark = HitMark(ListGlyph.Emoji("🧳"), null, inbox = false)))
            vm.remember()
        }
        assertEquals(listOf(RecentSearch(listOf(plain), "")), vm.recent.value)
        vm.restore(vm.recent.value.single())
        vm.remember()
        assertEquals(1, vm.recent.value.size)
    }

    // @feature:views.jump-to-recent
    @Test
    fun theTasksOpenedOrAddedLastGoWithAnEmptySearch() {
        val saved = java.util.concurrent.atomic.AtomicReference<RecentTasks>()
        val core = Fake()
        val store = object : SearchStore {
            override fun load() = emptyList<RecentSearch>()

            override fun save(searches: List<RecentSearch>) = Unit

            override fun loadTasks() = RecentTasks(listOf("a", "b"), "a")

            override fun saveTasks(tasks: RecentTasks) = saved.set(tasks)
        }
        val vm = SearchViewModel(core, store)
        waitFor { vm.tasks.value.ids == listOf("a", "b") }
        vm.rememberTask("b")
        // One added since comes first; the one opened last stays marked.
        vm.rememberTask("new", added = true)
        assertEquals(RecentTasks(listOf("new", "b", "a"), "b"), vm.tasks.value)
        waitFor { saved.get() == vm.tasks.value }

        vm.hold()
        waitFor { SearchViewModel.keyOf("", listOf("new", "b", "a")) in core.watching }
        // Typed, they play no part.
        vm.type("m")
        waitFor { SearchViewModel.keyOf("m") in core.watching }
        vm.release()

        for (i in 1..9) vm.rememberTask("t$i")
        assertEquals((9 downTo 2).map { "t$it" }, vm.tasks.value.ids)
    }

    @Test
    fun theKeptTasksReadBackAsWritten() {
        val tasks = RecentTasks(listOf("a", "b"), "b")
        assertEquals(tasks, SearchStore.readTasks(SearchStore.writeTasks(tasks)))
        assertEquals(RecentTasks(listOf("a")), SearchStore.readTasks(SearchStore.writeTasks(RecentTasks(listOf("a")))))
        assertEquals(RecentTasks(), SearchStore.readTasks(null))
        assertEquals(RecentTasks(), SearchStore.readTasks("not json"))
    }

    @Test
    fun theKeptSearchesReadBackAsWritten() {
        val searches = listOf(
            RecentSearch(listOf(FilterOption(FilterKind.Person, "@u1", "", you = true), FilterOption(FilterKind.List, "in:l1", "Trip to Lisbon")), "passport"),
            RecentSearch(emptyList(), "milk"),
        )
        assertEquals(searches, SearchStore.read(SearchStore.write(searches)))
        assertEquals(emptyList<RecentSearch>(), SearchStore.read(null))
        assertEquals(emptyList<RecentSearch>(), SearchStore.read("not json"))
        assertEquals(emptyList<RecentSearch>(), SearchStore.read("""[{"words":"x","chips":[{"kind":"Nope","token":"","name":""}]}]"""))
    }

    // @feature:search.recent
    @Test
    fun theKeptSearchesAreSealedAndGoAtLogout() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val context = ApplicationProvider.getApplicationContext<Context>()
        val file = context.getSharedPreferences("search", Context.MODE_PRIVATE)
        try {
            val searches = listOf(RecentSearch(emptyList(), "dentist"))
            SearchStore.prefs(context).save(searches)
            assertFalse(file.all.values.any { "dentist" in it.toString() })
            assertEquals(searches, SearchStore.prefs(context).load())

            val vm = SearchViewModel(Fake(), SearchStore.prefs(context))
            waitFor { vm.recent.value == searches }
            vm.rememberTask("a")
            waitFor { SearchStore.prefs(context).loadTasks().ids == listOf("a") }
            // No searches kept leaves the recent tasks.
            SearchStore.prefs(context).save(emptyList())
            assertEquals(listOf("a"), SearchStore.prefs(context).loadTasks().ids)
            vm.type("passport")
            vm.forget()
            assertEquals(RecentTasks(), vm.tasks.value)
            assertEquals(emptyList<RecentSearch>(), vm.recent.value)
            assertEquals("", vm.query)
            waitFor { file.all.isEmpty() }

            // What an older version kept unsealed goes too.
            file.edit().putString("recent", SearchStore.write(searches)).commit()
            assertEquals(emptyList<RecentSearch>(), SearchStore.prefs(context).load())
            assertTrue(file.all.isEmpty())
        } finally {
            Vault.testKey = null
        }
    }
}
