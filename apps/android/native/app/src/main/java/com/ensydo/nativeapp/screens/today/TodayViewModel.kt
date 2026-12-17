package com.ensydo.nativeapp.screens.today

import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.ScreenViewModel
import com.ensydo.nativeapp.screens.tickAtDayEnd
import com.ensydo.nativeapp.screens.calendar.CalendarEventModel
import com.ensydo.nativeapp.screens.calendar.EventHold
import com.ensydo.nativeapp.screens.list.ListStore
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Today (the reference screen: apps/android/native/AGENTS.md, "How to build a screen"): the
 * core's Today model, parsed off the main thread into [TodayModel] snapshots. Ticking a task goes
 * through the app's write ([onCheck], the same as a list's), and the core's next model shows it.
 * When the day the core named ends, or one of the day's events does, it sends the core a `tick`,
 * so Today moves on (to the next day, or the event drawn past).
 */
class TodayViewModel(
    screens: ScreenSource,
    private val store: ListStore? = null,
    io: CoroutineDispatcher = Dispatchers.IO,
) : ScreenViewModel<TodayModel>(screens, Route.Today.coreKey) {
    override fun parse(json: JSONObject) = TodayModel.parse(json)

    private val io = io.limitedParallelism(1)

    private val _routinesFolded = MutableStateFlow(false)

    /** The routines' block is folded: `habits:today` in the folded keys the list pages keep too (`ListHabits.svelte`). */
    val routinesFolded: StateFlow<Boolean> = _routinesFolded.asStateFlow()

    init {
        viewModelScope.tickAtDayEnd(screens, state.map { (it as? ScreenState.Ready)?.model?.nextTickAt })
        if (store != null) viewModelScope.launch(this.io) { _routinesFolded.value = ROUTINES_FOLD in store.folded() }
    }

    /** The event whose details are open over the Schedule. */
    private val events = EventHold(screens, viewModelScope)

    /**
     * Event [key]'s details (the core's `calendarEvent` screen), watched until [releaseEvent]:
     * one at a time, as Today opens one sheet.
     */
    fun holdEvent(key: String): StateFlow<ScreenState<CalendarEventModel>> = events.hold(key)

    fun releaseEvent(key: String) = events.release(key)

    override fun onCleared() {
        events.close()
        super.onCleared()
    }

    /** Folds the routines' block, or unfolds it. */
    // @feature:habits.today-strip
    fun toggleRoutines() {
        val on = !_routinesFolded.value
        _routinesFolded.value = on
        store?.let { s -> viewModelScope.launch(io) { s.setFolded(ROUTINES_FOLD, on) } }
    }

    companion object {
        /** Today's routines' fold key (the web's `habits:today`). */
        const val ROUTINES_FOLD = "habits:today"
    }
}
