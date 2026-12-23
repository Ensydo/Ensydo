package com.ensydo.nativeapp.screens.history

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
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
 * History's Completed and Won't do over the core's `completed` screen: which tab, the days folded
 * and how many rows travel in its key ([Look]), so a change of them watches the new key while
 * [state] keeps the last model until the core's next arrives. Read and parsed off the main thread.
 */
class CompletedViewModel(private val screens: ScreenSource, wontdo: Boolean = false) : ViewModel() {
    /** What the key carries: the tab, the days folded (this session's), how many rows. */
    data class Look(val wontdo: Boolean, val folded: Set<String> = emptySet(), val limit: Int = PAGE) {
        fun key(): String = JSONObject().put("screen", "completed").apply {
            if (wontdo) put("wontdo", true)
            if (folded.isNotEmpty()) put("folded", JSONArray(folded.toList()))
            if (limit != PAGE) put("limit", limit)
        }.toString()
    }

    private val _look = MutableStateFlow(Look(wontdo))
    val look: StateFlow<Look> = _look.asStateFlow()

    private val _state = MutableStateFlow<ScreenState<CompletedModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<CompletedModel>> = _state.asStateFlow()

    init {
        viewModelScope.launch(Dispatchers.Default) {
            _look.collectLatest { look ->
                val key = look.key()
                val changes = MutableStateFlow(0L)
                val watch = screens.watch(key) { changes.update { it + 1 } }
                try {
                    changes.collectLatest {
                        val json = screens.read(key)?.let(::JSONObject) ?: return@collectLatest
                        if (json.optString("screen") != "completed") return@collectLatest
                        _state.value = try {
                            ScreenState.Ready(CompletedModel.parse(json))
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

    /** The Completed tab, or Won't do. */
    fun showWontdo(on: Boolean) = _look.update { if (it.wontdo == on) it else Look(on) }

    /** Folds [day] away, or opens it. */
    fun fold(day: String) = _look.update { it.copy(folded = if (day in it.folded) it.folded - day else it.folded + day) }

    /** The page neared its end while the core has more: a page more. */
    fun more() = _look.update { it.copy(limit = it.limit + PAGE) }

    companion object {
        /** The core's `completed::PAGE`. */
        const val PAGE = 200
    }
}
