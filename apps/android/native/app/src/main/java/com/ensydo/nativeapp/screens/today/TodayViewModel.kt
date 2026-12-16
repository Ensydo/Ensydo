package com.ensydo.nativeapp.screens.today

import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.ScreenViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Today (the reference screen: apps/android/native/AGENTS.md, "How to build a screen"): the
 * core's Today model, parsed off the main thread into [TodayModel] snapshots. Ticking a task goes
 * through the app's write ([onCheck], the same as a list's), and the core's next model shows it.
 * When the day the core named ends, it sends the core a `tick`, so Today moves on to the next day.
 */
class TodayViewModel(screens: ScreenSource) : ScreenViewModel<TodayModel>(screens, Route.Today.coreKey) {
    override fun parse(json: JSONObject) = TodayModel.parse(json)

    init {
        viewModelScope.launch {
            state.map { (it as? ScreenState.Ready)?.model?.nextDayAt }.distinctUntilChanged().collectLatest { at ->
                if (at == null) return@collectLatest
                delay((at - System.currentTimeMillis()).coerceAtLeast(0) + TICK_LATE_MS)
                val now = System.currentTimeMillis()
                screens.send { JSONObject().put("feature", "screens").put("event", "tick").put("now", now) }
            }
        }
    }

    private companion object {
        /** A moment after the day ends, so the core's clock is surely past it. */
        const val TICK_LATE_MS = 1_000L
    }
}
