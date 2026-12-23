package com.ensydo.nativeapp.screens.history

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

/**
 * Activity over the core's `activity` screen. The filters are this page's (as the web's), carried
 * by the key: choosing one watches the new key while [state] keeps the last model until the
 * core's arrives. Words typed in the search field wait a moment ([TYPING_MS]) before they're a
 * key. "Show more" is the same key with a larger limit; a filter changed starts from the first
 * step again. Read and parsed off the main thread.
 */
class ActivityViewModel(private val screens: ScreenSource) : ViewModel() {
    private data class Key(val filters: ActivityFilters, val limit: Int)

    private val key = MutableStateFlow(Key(ActivityFilters(), 0))

    /** The filters as chosen (the search field shows their words as typed). */
    private val _filters = MutableStateFlow(ActivityFilters())
    val filters: StateFlow<ActivityFilters> = _filters.asStateFlow()

    private val _state = MutableStateFlow<ScreenState<ActivityModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<ActivityModel>> = _state.asStateFlow()

    init {
        viewModelScope.launch(Dispatchers.Default) {
            var last: Key? = null
            key.collectLatest {
                // (Typing: the words wait until a pause.)
                if (last != null && last?.filters?.query != it.filters.query) delay(TYPING_MS)
                last = it
                follow(activityKey(it.filters, it.limit))
            }
        }
    }

    // @feature:history.activity
    fun person(id: String) = change { it.copy(people = it.people.toggle(id)) }

    fun list(id: String) = change { it.copy(lists = it.lists.toggle(id)) }

    fun kind(kind: ActivityKind) = change { it.copy(kinds = it.kinds.toggle(kind)) }

    fun query(words: String) = change { it.copy(query = words) }

    /** "All" in a chip's menu: [filter]'s choices let go. */
    fun all(filter: ActivityFilter) = change {
        when (filter) {
            ActivityFilter.People -> it.copy(people = emptySet())
            ActivityFilter.Lists -> it.copy(lists = emptySet())
            ActivityFilter.Kinds -> it.copy(kinds = emptySet())
        }
    }

    /** Clear filters. */
    fun clear() = change { ActivityFilters() }

    /** "Show more": the next [STEP] events. */
    fun more() = key.update { it.copy(limit = maxOf(it.limit, STEP) + STEP) }

    private fun change(f: (ActivityFilters) -> ActivityFilters) {
        val next = f(_filters.value)
        _filters.value = next
        key.value = Key(next, 0)
    }

    private fun <T> Set<T>.toggle(x: T): Set<T> = if (x in this) this - x else this + x

    /** Watches [key] until a newer one replaces it, reading its model on each change. */
    private suspend fun follow(key: String) {
        val changes = Channel<Unit>(Channel.CONFLATED)
        val watch = screens.watch(key) { changes.trySend(Unit) }
        try {
            for (ignored in changes) {
                // Null or loading: the last model stays until this key's arrives.
                val json = screens.read(key)?.let(::JSONObject) ?: continue
                if (json.optString("screen") != "activity") continue
                _state.value = try {
                    ScreenState.Ready(ActivityModel.parse(json))
                } catch (e: JSONException) {
                    Log.w(TAG, "Activity's model didn't parse: ${e::class.simpleName}")
                    ScreenState.Failed
                }
            }
        } finally {
            watch.close()
        }
    }

    internal companion object {
        const val TAG = "EnsydoActivity"

        /** How many more events "Show more" adds (the core's `activity::STEP`). */
        const val STEP = 60

        /** How long typing pauses before the words filter. */
        const val TYPING_MS = 200L
    }
}
