package com.ensydo.nativeapp.screens.bar

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

/**
 * The places opened last and Browse's favourites: this device's stored values (read from [store]
 * off the main thread) and the core's `bar` screen for them ([state]), watched with the key the
 * stored values make, so a new one re-keys it. Null until the core's first model.
 */
class BarViewModel(private val screens: ScreenSource, private val store: BarStore) : ViewModel() {
    private val _state = MutableStateFlow<BarModel?>(null)
    val state: StateFlow<BarModel?> = _state.asStateFlow()

    /** The places opened last on this device, newest first; null until read. */
    private val recent = MutableStateFlow<List<String>?>(null)

    /** Browse's favourite places as this device stores them; null until read. */
    private val favourites = MutableStateFlow<List<String>?>(null)

    /** The stored favourites that show nothing now (the last model left them out). */
    @Volatile
    private var hidden: Set<String> = emptySet()

    /** The place shown, as the bar's places name it (null: none of them). */
    private val current = MutableStateFlow<String?>(null)

    /** The place shown and its going first are one step: the load's own [remember] could else put the place before it on top. */
    private val newest = Any()

    /** Saves the recent places and the favourites one after another, so the last one written is the newest. */
    private val saving = Dispatchers.IO.limitedParallelism(1)

    init {
        viewModelScope.launch(Dispatchers.IO) {
            recent.compareAndSet(null, store.loadRecent())
            remember()
        }
        viewModelScope.launch(Dispatchers.IO) { favourites.compareAndSet(null, store.loadFavourites()) }
        viewModelScope.launch(Dispatchers.Default) {
            combine(recent.filterNotNull(), current, favourites.filterNotNull()) { r, c, f -> f to BarModel.key(r, c, f) }
                .distinctUntilChanged { a, b -> a.second == b.second }
                .collectLatest { (favoured, key) ->
                val changes = Channel<Unit>(Channel.CONFLATED)
                val watch = screens.watch(key) { changes.trySend(Unit) }
                try {
                    for (ignored in changes) {
                        val model = try {
                            screens.read(key)?.let(::JSONObject)?.takeIf { it.optString("screen") == "bar" }?.let(BarModel::parse)
                        } catch (e: JSONException) {
                            Log.w("EnsydoScreen", "the bar model didn't parse: ${e::class.simpleName}")
                            null
                        }
                        // A new key keeps the last model until its own comes: nothing blanks.
                        if (model != null) {
                            _state.value = model
                            hidden = favoured.toSet() - model.favourites.mapTo(HashSet()) { it.value }
                        }
                    }
                } finally {
                    watch.close()
                }
            }
        }
    }

    /** The app shows place [id] now (null: none to keep): an empty search offers it next time. */
    fun shown(id: String?) {
        synchronized(newest) {
            current.value = id
            remember()
        }
    }

    /** The web's `rememberList`: the place shown goes first among the recent ones (saved off the main thread). */
    private fun remember() {
        synchronized(newest) {
            val id = current.value ?: return
            val next = BarModel.remember(recent.value ?: return, id)
            recent.value = next
            viewModelScope.launch(saving) { store.saveRecent(next) }
        }
    }

    /** Browse's favourite [was] becomes [value] ([BarModel.withFavourite]: null adds, or takes out). */
    // @feature:views.browse-favourites
    fun favourite(was: String?, value: String?) {
        val next = favourites.updateAndGet { it?.let { f -> BarModel.withFavourite(f, was, value, hidden) } } ?: return
        viewModelScope.launch(saving) { store.saveFavourites(next) }
    }
}
