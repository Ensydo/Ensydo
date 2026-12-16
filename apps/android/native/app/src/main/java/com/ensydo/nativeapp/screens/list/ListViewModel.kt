package com.ensydo.nativeapp.screens.list

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

/**
 * A list's page over the core's list screen. The look (View options, the Completed chip) is kept
 * per list on the device ([ListStore], read once at the start and written on the side, both off
 * the main thread) and travels in the screen's key: a new look is a new key, so the old one is
 * hidden and the new one shown while [state] keeps the last model until the core's next arrives.
 * The core lays the list out; this only picks the look and parses the model.
 */
class ListViewModel(
    private val screens: ScreenSource,
    private val listId: String,
    private val store: ListStore,
    io: CoroutineDispatcher = Dispatchers.IO,
) : ViewModel() {
    /** One at a time, so the last write is the one that stays. */
    private val io = io.limitedParallelism(1)

    /** The look, null until read from the device. */
    private val _look = MutableStateFlow<ListLook?>(null)
    val look: StateFlow<ListLook?> = _look.asStateFlow()

    /** Folded sections' keys (the section's id, `none:<list>`, `<list>:pinned`). */
    private val _folded = MutableStateFlow<Set<String>>(emptySet())
    val folded: StateFlow<Set<String>> = _folded.asStateFlow()

    private val _state = MutableStateFlow<ScreenState<ListModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<ListModel>> = _state.asStateFlow()

    init {
        viewModelScope.launch(io) {
            _folded.value = store.folded()
            _look.value = store.look(listId)
        }
        viewModelScope.launch(Dispatchers.Default) {
            look.filterNotNull().collectLatest { look ->
                val changes = MutableStateFlow(0L)
                // A new key has no model yet: the last one stays until the core's arrives. After that, nothing is the core closing.
                var published = false
                val watch = screens.watch(listKey(listId, look)) { changes.update { it + 1 } }
                try {
                    changes.collectLatest { published = read(look, published) || published }
                } finally {
                    watch.close()
                }
            }
        }
    }

    /** Reads the model of [look]'s key into [state]; true when it had one. */
    private fun read(look: ListLook, published: Boolean): Boolean {
        val json = screens.read(listKey(listId, look))?.let(::JSONObject)
        val kind = json?.optString("screen")
        _state.value = try {
            when (kind) {
                null -> if (published) ScreenState.Loading else _state.value
                "loading" -> _state.value
                "missing" -> ScreenState.Missing
                else -> ScreenState.Ready(ListModel.parse(requireNotNull(json)))
            }
        } catch (e: JSONException) {
            Log.w("EnsydoScreen", "a list's model didn't parse: ${e::class.simpleName}")
            ScreenState.Failed
        }
        return kind != null && kind != "loading"
    }

    /** Sets the look and keeps it on the device. */
    fun setLook(next: ListLook) {
        _look.value = next
        viewModelScope.launch(io) { store.saveLook(listId, next) }
    }

    /** The Completed chip's next stop, from the stored look (so quick taps still go round). */
    fun cycleDone() {
        val look = _look.value ?: return
        setLook(look.withDoneMode(look.doneMode.next()))
    }

    fun setDoneMode(mode: DoneMode) {
        val look = _look.value ?: return
        setLook(look.withDoneMode(mode))
    }

    fun reset() {
        val look = _look.value ?: return
        setLook(look.reset())
    }

    /** The View options sheet's choice: the full config. */
    fun setView(view: ViewConfig) {
        val look = _look.value ?: return
        setLook(look.copy(view = view))
    }

    fun toggleFold(key: String) {
        val next = _folded.value.let { if (key in it) it - key else it + key }
        _folded.value = next
        viewModelScope.launch(io) { store.saveFolded(next) }
    }
}
