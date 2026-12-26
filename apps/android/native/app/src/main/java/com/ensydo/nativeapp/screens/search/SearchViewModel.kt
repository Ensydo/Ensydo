package com.ensydo.nativeapp.screens.search

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.calendar.EventHold
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.launch
import org.json.JSONArray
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
class SearchViewModel(
    private val screens: ScreenSource,
    private val store: SearchStore = SearchStore.None,
    private val related: RelatedSource = RelatedSource.None,
) : ViewModel() {
    private val words = MutableStateFlow("")
    private val chips = MutableStateFlow<List<FilterOption>>(emptyList())
    private val text = MutableStateFlow("")
    private val holders = MutableStateFlow(0)
    private val _state = MutableStateFlow<ScreenState<SearchModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<SearchModel>> = _state.asStateFlow()

    /** The related tasks [hits] (the core's JSON; null: none to ask) found for the words [text]. */
    private data class Found(val text: String, val hits: String?)

    private val found = MutableStateFlow<Found?>(null)

    /** The search's key, and whether it waits for the related tasks first. */
    private data class Want(val key: String, val wait: Boolean)

    /** The screen whose results are on screen: hidden once a newer one's are in. */
    private val shown = AtomicReference<AutoCloseable?>(null)

    private val _recent = MutableStateFlow<List<RecentSearch>>(emptyList())

    /** The searches run last on this device, the newest first. */
    val recent: StateFlow<List<RecentSearch>> = _recent.asStateFlow()

    private val _tasks = MutableStateFlow(RecentTasks())

    /** The tasks opened or added last on this device. */
    val tasks: StateFlow<RecentTasks> = _tasks.asStateFlow()

    /** Saves one after another, so the last one written is the newest. */
    private val saving = Dispatchers.IO.limitedParallelism(1)

    /** Task [id] was opened (or [added]) here: first among the recent ones, with nothing typed. */
    fun rememberTask(id: String, added: Boolean = false) {
        _tasks.update { it.with(id, added) }
        // (Not over the kept ones before they're read: that read saves both.)
        if (tasksRead) viewModelScope.launch(saving) { store.saveTasks(_tasks.value) }
    }

    @Volatile
    private var tasksRead = false

    /** Keeps what's typed and filtered as a recent search (nothing typed: nothing kept). */
    fun remember() {
        // Without the lists' icons: they aren't kept, and the same search with and without them is one.
        val search = RecentSearch(chips.value.map { it.copy(mark = null, face = null) }, words.value.trim())
        if (search.chips.isEmpty() && search.words.isEmpty()) return
        val next = (listOf(search) + _recent.value.filter { it != search }).take(SearchStore.MOST)
        _recent.value = next
        viewModelScope.launch(Dispatchers.IO) { store.save(next) }
    }

    /** Logged out: the searches and the recent tasks go, on screen and on this device. */
    fun forget() {
        _recent.value = emptyList()
        chips.value = emptyList()
        type("")
        _tasks.value = RecentTasks()
        viewModelScope.launch(Dispatchers.IO) { store.save(emptyList()) }
        viewModelScope.launch(saving) { store.saveTasks(RecentTasks()) }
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
        viewModelScope.launch(saving) {
            val kept = store.loadTasks()
            // Tasks opened before this read come first.
            tasksRead = true
            val all = _tasks.updateAndGet { now -> RecentTasks((now.ids + kept.ids.filter { it !in now.ids }).take(RecentTasks.KEPT), now.lastOpen ?: kept.lastOpen) }
            if (all != kept) store.saveTasks(all)
        }
        // @feature:search.by-meaning
        // The tasks related by meaning to the words typed, asked a moment after typing stops (the
        // web's `RelatedByMeaning`); the core shows them after the found ones.
        viewModelScope.launch(Dispatchers.IO) {
            combine(words, holders) { w, n -> if (n > 0) w.trim() else "" }
                .distinctUntilChanged()
                .collectLatest { w ->
                    if (w.length < MIN_RELATED) {
                        found.value = null
                        return@collectLatest
                    }
                    delay(PAUSE_MS)
                    found.value = Found(w, related.related(w))
                }
        }
        viewModelScope.launch(Dispatchers.Default) {
            // (The recent tasks change only what an empty search shows.)
            combine(text, words, holders, _tasks, found) { q, w, n, t, f ->
                if (n == 0) return@combine null
                val typed = w.trim()
                val hits = f?.takeIf { it.text == typed }?.hits
                // While the related tasks for these words are on their way, the list stays as it was, [HOLD_MS] at most.
                val wait = hits == null && typed.length >= MIN_RELATED && related.searchable()
                Want(keyOf(q, if (q.isBlank()) t.ids else emptyList(), hits), wait)
            }
                .distinctUntilChanged()
                .collectLatest { want ->
                    if (want == null) {
                        shown.getAndSet(null)?.close()
                        return@collectLatest
                    }
                    if (want.wait) delay(HOLD_MS)
                    follow(want.key)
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

    /** The details of an event a search found (the core's `calendarEvent` screen), while they're open. */
    // @feature:search.events
    val events = EventHold(screens, viewModelScope)

    private val _openEvent = MutableStateFlow<String?>(null)

    /** The key of the event whose details are open ([SearchEventSheet]). */
    val openEvent: StateFlow<String?> = _openEvent.asStateFlow()

    fun openEvent(key: String) {
        _openEvent.value = key
    }

    fun closeEvent() {
        _openEvent.value = null
    }

    override fun onCleared() {
        shown.getAndSet(null)?.close()
        events.close()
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

        /** Words shorter than this aren't searched by meaning (the core's `MIN_QUERY`). */
        const val MIN_RELATED = 3

        /** After the last letter, before asking the model (the web's `MEANING_RULES.pause`). */
        const val PAUSE_MS = 100L

        /** How long the list stays as it was until the related tasks are in, at most (`MEANING_RULES.hold`). */
        const val HOLD_MS = 400L

        /**
         * The core's screen key for [query], the tasks [opened] last here first among the recent
         * ones, and the tasks search by meaning found [related] (its JSON, `[{id,row,key}]`).
         */
        fun keyOf(query: String, opened: List<String> = emptyList(), related: String? = null): String = JSONObject()
            .put("screen", "search")
            .put("query", query)
            .apply { if (opened.isNotEmpty()) put("opened", JSONArray(opened)) }
            .apply { related?.let(::JSONArray)?.takeIf { it.length() > 0 }?.let { put("related", it) } }
            .toString()
    }
}

/**
 * Search by meaning, for the search (rOhEQvBu): the tasks related to some words, as the core's
 * search key takes them (`[{id,row,key}]`, JSON), or null when there's none to ask. Blocking.
 */
interface RelatedSource {
    fun related(text: String): String?

    /** Whether it can search now (on, a model, an index): only then does the list wait for it. */
    fun searchable(): Boolean

    object None : RelatedSource {
        override fun related(text: String): String? = null

        override fun searchable() = false
    }
}
