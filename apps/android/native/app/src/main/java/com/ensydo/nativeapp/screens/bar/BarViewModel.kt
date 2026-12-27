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
 * The phone bar's places (feature `views.phone-bar`): this device's stored values ([slots], read
 * from [store] off the main thread) and the core's `bar` screen for them ([state]), watched with
 * the key the stored values make, so a pick re-keys it. Null until the core's first model.
 */
class BarViewModel(private val screens: ScreenSource, private val store: BarSlotsStore) : ViewModel() {
    private val _slots = MutableStateFlow<List<String>?>(null)

    /** The values as this device stores them; null until read. */
    val slots: StateFlow<List<String>?> = _slots.asStateFlow()

    /**
     * The places as last written: a pick's, until the core resolves them for that key. A pick
     * swaps on these, so a second one before the core answers starts from the first's.
     */
    @Volatile
    private var last: List<String>? = null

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

    /** Saves the places and the recent ones one after another, so the last one written is the newest. */
    private val saving = Dispatchers.IO.limitedParallelism(1)

    init {
        viewModelScope.launch(Dispatchers.IO) { _slots.compareAndSet(null, store.load()) }
        viewModelScope.launch(Dispatchers.IO) {
            recent.compareAndSet(null, store.loadRecent())
            remember()
        }
        viewModelScope.launch(Dispatchers.IO) { favourites.compareAndSet(null, store.loadFavourites()) }
        viewModelScope.launch(Dispatchers.Default) {
            combine(_slots.filterNotNull(), recent.filterNotNull(), current, favourites.filterNotNull()) { s, r, c, f -> Triple(s, f, BarModel.key(s, r, c, f)) }
                .distinctUntilChanged { a, b -> a.third == b.third }
                .collectLatest { (keyed, favoured, key) ->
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
                        // A new key keeps the last model until its own comes: the bar never blanks.
                        if (model != null) {
                            _state.value = model
                            hidden = favoured.toSet() - model.favourites.mapTo(HashSet()) { it.value }
                            // Resolved for the newest stored places (no pick since): those are the base now.
                            if (_slots.value == keyed) last = model.places.map { it.value }
                        }
                    }
                } finally {
                    watch.close()
                }
            }
        }
    }

    /** The app shows place [id] now (null: none of the bar's): Search slid left offers it next time. */
    fun shown(id: String?) {
        current.value = id
        remember()
    }

    /** The web's `rememberList`: the place shown goes first among the recent ones (saved off the main thread). */
    private fun remember() {
        val id = current.value ?: return
        // (update retries when the load or another place lands at once.)
        val next = recent.updateAndGet { it?.let { r -> BarModel.remember(r, id) } } ?: return
        viewModelScope.launch(saving) { store.saveRecent(next) }
    }

    /** Browse's favourite [was] becomes [value] ([BarModel.withFavourite]: null adds, or takes out). */
    // @feature:views.browse-favourites
    fun favourite(was: String?, value: String?) {
        val next = favourites.updateAndGet { it?.let { f -> BarModel.withFavourite(f, was, value, hidden) } } ?: return
        viewModelScope.launch(saving) { store.saveFavourites(next) }
    }

    /** Place [i] opens [value] from now on: the one that held it gets place [i]'s (the core's `with_slot`). */
    fun pick(i: Int, value: String) {
        val base = last ?: _state.value?.places?.map { it.value } ?: return
        // (A swap of four strings, on the tap's thread so the next pick starts from it.)
        val next = BarModel.withSlot(base, i, value)
        last = next
        _slots.value = next
        viewModelScope.launch(saving) { store.save(next) }
    }
}
