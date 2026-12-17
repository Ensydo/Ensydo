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
 */
class SearchViewModel(private val screens: ScreenSource) : ViewModel() {
    private val text = MutableStateFlow("")
    private val holders = MutableStateFlow(0)
    private val _state = MutableStateFlow<ScreenState<SearchModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<SearchModel>> = _state.asStateFlow()

    /** The screen whose results are on screen: hidden once a newer one's are in. */
    private val shown = AtomicReference<AutoCloseable?>(null)

    /** What was typed last. */
    val query: String get() = text.value

    /** What's typed (the core reads filters from it: `#tag`, `in:list`, `@person`, `is:done`). */
    fun type(query: String) {
        text.value = query
    }

    /** Searching while held (a card or field on screen); [release] it when it leaves. */
    fun hold() {
        holders.update { it + 1 }
    }

    fun release() {
        holders.update { (it - 1).coerceAtLeast(0) }
    }

    init {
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

        /** The core's screen key for [query]. */
        fun keyOf(query: String): String = JSONObject().put("screen", "search").put("query", query).toString()
    }
}
