package com.ensydo.nativeapp.screens

import android.util.Log
import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

/** What a screen draws: its model once the core has one. */
@Immutable
sealed interface ScreenState<out T> {
    /** The core hasn't published this screen's model yet. */
    data object Loading : ScreenState<Nothing>

    data class Ready<T>(val model: T) : ScreenState<T>

    /** The core has no such thing (a deleted task's card). */
    data object Missing : ScreenState<Nothing>

    /** The model didn't parse: a mismatch between this app and the core (logged, never content). */
    data object Failed : ScreenState<Nothing>
}

/**
 * A screen over one of the core's screens (apps/android/native/AGENTS.md, "How to build a
 * screen"): it watches [key] while it lives, and each time the core says the model changed, reads
 * and parses it off the main thread into an immutable snapshot, [state]. A burst of changes reads
 * once (the newest). No app logic: what the screen shows is the core's; [parse] only turns its
 * JSON into Kotlin values.
 */
abstract class ScreenViewModel<T : Any>(
    protected val screens: ScreenSource,
    private val key: String,
) : ViewModel() {
    private val changes = MutableStateFlow(0L)
    private val _state = MutableStateFlow<ScreenState<T>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<T>> = _state.asStateFlow()

    private val watch = screens.watch(key) { changes.update { it + 1 } }

    init {
        viewModelScope.launch(Dispatchers.Default) {
            changes.collectLatest {
                // Null: no core (signed out, or a new one starting) or nothing published yet.
                val json = screens.read(key)?.let(::JSONObject)
                _state.value = try {
                    when (json?.optString("screen")) {
                        null, "loading" -> ScreenState.Loading
                        "missing" -> ScreenState.Missing
                        else -> ScreenState.Ready(parse(json))
                    }
                } catch (e: JSONException) {
                    Log.w(TAG, "a screen's model didn't parse: ${e::class.simpleName}")
                    ScreenState.Failed
                }
            }
        }
    }

    /** The core's model as Kotlin values. Runs off the main thread. */
    protected abstract fun parse(json: JSONObject): T

    override fun onCleared() {
        watch.close()
    }

    private companion object {
        const val TAG = "EnsydoScreen"
    }
}
