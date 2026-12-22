package com.ensydo.nativeapp.ui

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.launch

/**
 * A look or feature in the making, off until it's decided or done (the web's `devFlag`,
 * dev-flags.svelte.ts): a switch in Settings › Developer, on this device only. [name] is what it's
 * stored under and its row's tag (`dev-<name>`), [task] the task it belongs to. English only.
 */
@Immutable
data class DevSwitch(val name: String, val label: String, val desc: String, val task: String)

/**
 * Every switch, in the order Settings › Developer lists them. A new one is a `val` here and a line
 * in [all]; read it where the UI branches with `devOn(DevSwitches.Foo)`. Done or dropped: remove
 * it with its `devOn` checks (its stored value is ignored then).
 */
object DevSwitches {
    val all: List<DevSwitch> = listOf()
}

/** This device's Developer: whether Settings lists it ([shown]), and the names of the switches that are on. */
@Immutable
data class DevState(val shown: Boolean = false, val on: Set<String> = emptySet()) {
    fun isOn(switch: DevSwitch) = switch.name in on
}

/** The switches as the screens see them; all off in previews and tests that don't provide any. */
val LocalDev = compositionLocalOf { DevState() }

/** Whether [switch] is on, on this device. */
@Composable
fun devOn(switch: DevSwitch): Boolean = LocalDev.current.isOn(switch)

/**
 * This device's [DevState], kept in the SharedPreferences "developer". Read and written off the
 * main thread, as [AppearanceStore]: [state] is null until it has been read, a change applies at
 * once and is written after.
 */
class DevStore(private val prefs: () -> SharedPreferences) {
    private val _state = MutableStateFlow<DevState?>(null)
    val state: StateFlow<DevState?> = _state.asStateFlow()

    @OptIn(ExperimentalCoroutinesApi::class)
    private val disk = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

    /** Reads it once (a later call does nothing); a change made meanwhile wins. */
    fun load() {
        disk.launch {
            if (_state.value != null) return@launch
            val read = runCatching {
                prefs().let { DevState(it.getBoolean(SHOWN, false), it.getStringSet(ON, null).orEmpty().toSet()) }
            }.getOrDefault(DevState())
            _state.compareAndSet(null, read)
        }
    }

    fun set(switch: DevSwitch, on: Boolean) = change { it.copy(on = if (on) it.on + switch.name else it.on - switch.name) }

    /** Lists Developer in Settings, or hides it; hidden, the switches stay as they are (the web's five taps). */
    fun toggleShown() = change { it.copy(shown = !it.shown) }

    private fun change(by: (DevState) -> DevState) {
        val next = _state.updateAndGet { by(it ?: DevState()) } ?: return
        disk.launch { prefs().edit().putBoolean(SHOWN, next.shown).putStringSet(ON, next.on).commit() }
    }

    companion object {
        const val PREFS = "developer"
        const val SHOWN = "shown"
        const val ON = "on"

        @Volatile
        private var app: DevStore? = null

        /** The app's one store (the activity reads it at start; Settings changes it). */
        fun of(context: Context): DevStore = app ?: synchronized(this) {
            app ?: context.applicationContext.let { c -> DevStore { c.getSharedPreferences(PREFS, Context.MODE_PRIVATE) }.also { app = it } }
        }
    }
}
