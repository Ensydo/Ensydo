package com.ensydo.nativeapp.screens.search

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

/**
 * Search (the core's `{"screen":"search","query":…}`): one core screen per text typed. A new text
 * shows its screen; the results on screen stay until the new one's are read, then the old screen
 * is hidden (so typing never blanks the card). A text typed while the last is still being read
 * replaces it (only the newest is read). Reading and parsing run off the main thread.
 *
 * Searching is on only while something [hold]s it (the bar's card, the lifted field): with nobody
 * holding it, no search screen is shown, so the core doesn't keep one up to date.
 *
 * Filters picked from the core's options are chips ([filters]), kept apart from the words typed:
 * the query is the chips' tokens, then the words. A search run (a result picked, Search on the
 * keyboard) is kept in [recent], on this device.
 */
class SearchViewModel(private val screens: ScreenSource, private val store: SearchStore = SearchStore.None) : ViewModel() {
    private val words = MutableStateFlow("")
    private val chips = MutableStateFlow<List<FilterOption>>(emptyList())
    private val text = MutableStateFlow("")
    private val holders = MutableStateFlow(0)
    private val _state = MutableStateFlow<ScreenState<SearchModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<SearchModel>> = _state.asStateFlow()

    /** The screen whose results are on screen: hidden once a newer one's are in. */
    private val shown = AtomicReference<AutoCloseable?>(null)

    private val _recent = MutableStateFlow<List<RecentSearch>>(emptyList())

    /** The searches run last on this device, the newest first. */
    val recent: StateFlow<List<RecentSearch>> = _recent.asStateFlow()

    /** Keeps what's typed and filtered as a recent search (nothing typed: nothing kept). */
    fun remember() {
        val search = RecentSearch(chips.value, words.value.trim())
        if (search.chips.isEmpty() && search.words.isEmpty()) return
        val next = (listOf(search) + _recent.value.filter { it != search }).take(SearchStore.MOST)
        _recent.value = next
        viewModelScope.launch(Dispatchers.IO) { store.save(next) }
    }

    /** Logged out: the searches go, on screen and on this device. */
    fun forget() {
        _recent.value = emptyList()
        chips.value = emptyList()
        type("")
        viewModelScope.launch(Dispatchers.IO) { store.save(emptyList()) }
    }

    /** A recent search tapped: its chips and words again. */
    fun restore(search: RecentSearch) {
        chips.value = search.chips
        type(search.words)
    }

    /** The words typed last (without the chips). */
    val query: String get() = words.value

    /** The filters on, as chips. */
    val filters: StateFlow<List<FilterOption>> = chips.asStateFlow()

    /** What's typed besides the chips (the core reads filters from it too: `#tag`, `is:done`). */
    fun type(query: String) {
        words.value = query
        text.value = queryOf(chips.value, query)
    }

    /** A filter picked: it becomes a chip in place of what was being typed. The words left. */
    fun pick(option: FilterOption): String {
        if (chips.value.none { it.token == option.token }) chips.value = chips.value + option
        type(withoutTyped(words.value))
        return words.value
    }

    /** Takes a chip off. */
    fun unpick(option: FilterOption) {
        chips.value = chips.value.filter { it.token != option.token }
        type(words.value)
    }

    /** Nothing typed and no filters: a new search. */
    fun clear() {
        chips.value = emptyList()
        type("")
    }

    /** Searching while held (a card or field on screen); [release] it when it leaves. */
    fun hold() {
        holders.update { it + 1 }
    }

    fun release() {
        holders.update { (it - 1).coerceAtLeast(0) }
    }

    init {
        viewModelScope.launch(Dispatchers.IO) {
            val kept = store.load()
            // A search remembered before this read comes first.
            _recent.update { now -> (now + kept.filter { it !in now }).take(SearchStore.MOST) }
        }
        viewModelScope.launch(Dispatchers.Default) {
            combine(text, holders) { q, n -> if (n > 0) q else null }
                .distinctUntilChanged()
                .collectLatest { q ->
                    if (q == null) {
                        shown.getAndSet(null)?.close()
                        return@collectLatest
                    }
                    follow(keyOf(q))
                }
        }
    }

    /** Watches [key] until a newer text replaces it, reading its model on each change. */
    private suspend fun follow(key: String) {
        val changes = Channel<Unit>(Channel.CONFLATED)
        val watch = screens.watch(key) { changes.trySend(Unit) }
        try {
            for (ignored in changes) {
                val json = screens.read(key)?.let(::JSONObject) ?: continue
                if (json.optString("screen") != "search") continue
                _state.value = try {
                    ScreenState.Ready(SearchModel.parse(json))
                } catch (e: JSONException) {
                    Log.w(TAG, "search's model didn't parse: ${e::class.simpleName}")
                    ScreenState.Failed
                }
                // Its results are on screen: the previous text's screen can go.
                val before = shown.getAndSet(watch)
                if (before !== watch) before?.close()
            }
        } finally {
            // Replaced before its results came: it never showed, so it goes now.
            if (shown.get() !== watch) watch.close()
        }
    }

    override fun onCleared() {
        shown.getAndSet(null)?.close()
    }

    companion object {
        private const val TAG = "EnsydoSearch"

        /**
         * The query for [chips] and [words]: each chip's token and a space (a finished word, so the
         * core doesn't read it as being typed), then the words.
         */
        fun queryOf(chips: List<FilterOption>, words: String): String = chips.joinToString("") { it.token + " " } + words

        /** [words] without the word being typed at the end (`withoutTyped`), with a space to go on. */
        fun withoutTyped(words: String): String = words.replace(Regex("\\S*$"), "").trimEnd().let { if (it.isEmpty()) it else "$it " }

        /** The core's screen key for [query]. */
        fun keyOf(query: String): String = JSONObject().put("screen", "search").put("query", query).toString()
    }
}
