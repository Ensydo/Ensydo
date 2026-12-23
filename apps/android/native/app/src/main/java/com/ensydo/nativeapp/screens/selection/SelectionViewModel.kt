package com.ensydo.nativeapp.screens.selection

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.ui.dates.WhenEdit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject
import com.ensydo.nativeapp.tips.Tips

/**
 * The tasks selected for a bulk action (wACw0oRv; the web's `workspace/selection.svelte.ts`
 * `picked` and `BatchBar`), over the core's selection screen. Which tasks were picked is the
 * screen's key: picking or unpicking one shows a new key and hides the old, as a list's look
 * does, and [state] is the core's model for it (the ones still there, their list, how many are
 * open), null while nothing is selected. The bar's actions send the core's batch events.
 */
class SelectionViewModel(
    private val screens: ScreenSource,
    /** The lists this device shows as notebooks (ListStore.notebooks), read on the core's thread. */
    private val notebooks: () -> List<String> = { emptyList() },
) : ViewModel() {
    /** The ids picked, in order: the key. Taps change it; the core empties it when every one is gone. */
    private val asked = MutableStateFlow<List<String>>(emptyList())

    private val _state = MutableStateFlow<SelectionModel?>(null)
    val state: StateFlow<SelectionModel?> = _state.asStateFlow()

    init {
        viewModelScope.launch(Dispatchers.Default) {
            asked.collectLatest { ids ->
                if (ids.isEmpty()) {
                    _state.value = null
                    return@collectLatest
                }
                val key = SelectionModel.key(ids)
                val changes = MutableStateFlow(0L)
                val watch = screens.watch(key) { changes.update { it + 1 } }
                try {
                    changes.collectLatest { read(key, ids) }
                } finally {
                    watch.close()
                }
            }
        }
    }

    private fun read(key: String, ids: List<String>) {
        // Null or loading: the last model stays until the new key's comes (no flicker as one is added).
        val json = screens.read(key)?.let(::JSONObject) ?: return
        if (json.optString("screen") != "selection") return
        try {
            val model = SelectionModel.parse(json)
            _state.value = model.takeIf { it.ids.isNotEmpty() }
            // Every one gone (deleted here or elsewhere): nothing is selected, so a tap opens again.
            if (model.ids.isEmpty()) asked.compareAndSet(ids, emptyList())
        } catch (e: JSONException) {
            Log.w("EnsydoScreen", "the selection's model didn't parse: ${e::class.simpleName}")
        }
    }

    /**
     * Whether a selection is on screen (the core's model, which the tint and the bar draw): a
     * row's tap then picks it too (the web's touch tap). A pick the core hasn't shown yet doesn't
     * count, so a tap never toggles where nothing looks selected.
     */
    val active: Boolean get() = _state.value != null

    /** The screen the selection was made on: another lets it go (the web clears `picked` on another view). */
    private var on: Any? = null

    /** The screen shown now; a new one ends the selection. The same one again (the activity re-created on a rotation) keeps it. */
    fun onScreen(screen: Any) {
        if (on != null && on != screen) clear()
        on = screen
    }

    /** Picks [id], or lets it go when it's picked (a left swipe, or a tap while selecting). */
    fun toggle(id: String) {
        asked.update { if (id in it) it - id else it + id }
    }

    /** Picks [id] and keeps it picked (a long press, the web's `hold`): holding a picked one again doesn't let it go. */
    fun hold(id: String) {
        // Swiping selects too, and faster (tips).
        Tips.slow("swipe")
        asked.update { if (id in it) it else it + id }
    }

    fun clear() {
        asked.value = emptyList()
    }

    /** Done: completes the open ones. */
    fun complete() = batch("complete") { it }

    /** Delete: to the trash, each with its subtasks. */
    fun trash() = batch("trash") { it }

    /** Move: into list [listId], without a section; into a notebook, tasks become notes (notes.notebook). */
    fun move(listId: String) = batch("move") { it.put("listId", listId).put("notebook", listId in notebooks()) }

    /** Pin: pins them, or unpins them when every one is pinned; they stay selected, as on the web. */
    fun pin() = batch("pin", keep = true) { it }

    /** Priority: 0 (none) to 3 (high); they stay selected, as on the web. */
    fun priority(priority: Int) {
        BatchEvents.priority(screens, _state.value?.ids ?: return, priority)
    }

    /**
     * Turn into: open tasks into notes ([note]) or notes into tasks; they stay selected, as on the
     * web. No notebooks: the native app doesn't show any.
     */
    fun convert(note: Boolean) {
        BatchEvents.convert(screens, _state.value?.ids ?: return, note)
    }

    /** When: one tap in the When picker, made to each of them; they stay selected, as on the web. */
    fun editWhen(edit: WhenEdit) = batch("when", keep = true) { it.also(edit::into) }

    /** Tag (the tag sheet): adds [tag] to those without it, or removes it from all; they stay selected, as on the web. */
    fun tag(tag: String, add: Boolean) {
        BatchEvents.tag(screens, _state.value?.ids ?: return, tag, add)
    }

    /** Assign: to member [assignee], or unassigns them (null); they stay selected, as on the web. */
    fun assign(assignee: String?) {
        BatchEvents.assign(screens, _state.value?.ids ?: return, assignee)
    }

    /** Sends one batch event for the selected tasks (the core's, still there) and ends the selection unless [keep]. */
    private fun batch(event: String, keep: Boolean = false, more: (JSONObject) -> JSONObject) {
        BatchEvents.send(screens, event, _state.value?.ids ?: return, more)
        if (!keep) clear()
    }
}
