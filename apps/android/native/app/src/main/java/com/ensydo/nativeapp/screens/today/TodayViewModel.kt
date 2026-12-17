package com.ensydo.nativeapp.screens.today

import android.util.Log
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.ScreenViewModel
import com.ensydo.nativeapp.screens.tickAtDayEnd
import com.ensydo.nativeapp.screens.calendar.CalendarEventModel
import com.ensydo.nativeapp.screens.list.ListStore
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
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

    /** The event whose details are open: its key, its watch and its model. */
    private class Open(val key: String, val watch: AutoCloseable, val job: Job, val state: StateFlow<ScreenState<CalendarEventModel>>)

    private var open: Open? = null

    /**
     * Event [key]'s details (the core's `calendarEvent` screen), watched until [releaseEvent]:
     * one at a time, as Today opens one sheet.
     */
    fun holdEvent(key: String): StateFlow<ScreenState<CalendarEventModel>> {
        open?.takeIf { it.key == key }?.let { return it.state }
        open?.let(::close)
        val coreKey = Route.Calendar.eventKeyOf(key)
        val changes = MutableStateFlow(0L)
        val state = MutableStateFlow<ScreenState<CalendarEventModel>>(ScreenState.Loading)
        val watch = screens.watch(coreKey) { changes.update { it + 1 } }
        val job = viewModelScope.launch(Dispatchers.Default) {
            changes.collectLatest {
                val json = screens.read(coreKey)?.let(::JSONObject)
                state.value = try {
                    when (json?.optString("screen")) {
                        null, "loading" -> ScreenState.Loading
                        "missing" -> ScreenState.Missing
                        else -> ScreenState.Ready(CalendarEventModel.parse(json))
                    }
                } catch (e: JSONException) {
                    Log.w(TAG, "an event's model didn't parse: ${e::class.simpleName}")
                    ScreenState.Failed
                }
            }
        }
        return Open(key, watch, job, state.asStateFlow()).also { open = it }.state
    }

    fun releaseEvent(key: String) {
        open?.takeIf { it.key == key }?.let(::close)
    }

    private fun close(o: Open) {
        o.job.cancel()
        o.watch.close()
        if (open === o) open = null
    }

    override fun onCleared() {
        open?.let(::close)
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

        private const val TAG = "EnsydoScreen"
    }
}
