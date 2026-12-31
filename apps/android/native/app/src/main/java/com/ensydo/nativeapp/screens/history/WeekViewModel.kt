package com.ensydo.nativeapp.screens.history

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Your week over the core's `week` screen: whether every waiting task shows travels in its key, so
 * Show all watches the new key while [state] keeps the last model until the core's next arrives.
 * Read and parsed off the main thread.
 */
class WeekViewModel(private val screens: ScreenSource, private val now: () -> Long = System::currentTimeMillis) : ViewModel() {
    private val all = MutableStateFlow(false)

    private val _state = MutableStateFlow<ScreenState<WeekModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<WeekModel>> = _state.asStateFlow()

    init {
        viewModelScope.launch(Dispatchers.Default) {
            all.collectLatest { all ->
                val key = key(all)
                val changes = MutableStateFlow(0L)
                val watch = screens.watch(key) { changes.update { it + 1 } }
                try {
                    changes.collectLatest {
                        val json = screens.read(key)?.let(::JSONObject) ?: return@collectLatest
                        if (json.optString("screen") != "week") return@collectLatest
                        _state.value = try {
                            ScreenState.Ready(WeekModel.parse(json))
                        } catch (e: JSONException) {
                            Log.w("EnsydoScreen", "a screen's model didn't parse: ${e::class.simpleName}")
                            ScreenState.Failed
                        }
                    }
                } finally {
                    watch.close()
                }
            }
        }
    }

    /** Shows every waiting task, not the first few. */
    fun showAll() {
        all.value = true
    }

    /** Moves waiting task [id] to [to] (`today`, `tomorrow`, `nextWeek`, or a date), keeping its time. */
    // @feature:history.week
    fun move(id: String, to: String) {
        val at = now()
        screens.send { moveEvent(id, to, at) }
    }

    companion object {
        /** The core's screen key. */
        fun key(all: Boolean): String = if (all) """{"screen":"week","all":true}""" else Route.Week.coreKey

        /** The core's batch `reschedule`, for this task alone. */
        fun moveEvent(id: String, to: String, at: Long): JSONObject {
            val day: Any = if (to.firstOrNull()?.isDigit() == true) JSONObject().put("on", to) else to
            return AppViewModel.event("batch", "reschedule").put("now", at).put("to", day).put("ids", JSONArray().put(id))
        }
    }
}
