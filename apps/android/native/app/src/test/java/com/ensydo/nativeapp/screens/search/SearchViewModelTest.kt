package com.ensydo.nativeapp.screens.search

import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.assertEquals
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

        fun compute(query: String) {
            val key = SearchViewModel.keyOf(query)
            models[key] = """{"screen":"search","query":${JSONObject.quote(query)},"tasks":[],"hiddenTasks":0,"lists":[],"tags":[],"hiddenTags":0,"recent":${query.isEmpty()}}"""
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
}
