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
import java.util.concurrent.atomic.AtomicReference

/**
 * Today (the reference screen: apps/android/native/AGENTS.md, "How to build a screen"): the
 * core's Today model, parsed off the main thread into [TodayModel] snapshots. Ticking a task goes
 * through the app's write ([onCheck], the same as a list's), and the core's next model shows it.
 * When the day the core named ends, or one of the day's events does, it sends the core a `tick`,
 * so Today moves on (to the next day, or the event drawn past).
 *
 * Read by windows as a list is (`screens/window.rs`): the core hands the rows of the window asked
 * for ([window]) and its parts' counts, so a change costs the same with 20,000 tasks due today as
 * with 20. The window is asked for as the screen opens, and again whenever a whole model comes
 * (the core opened anew, or the ask went before Today was there).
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

    /** The window asked for (the core's items); moved by [window] on the main thread. */
    private val asked = AtomicReference(IntRange(0, FIRST - 1))

    init {
        send(asked.get())
        viewModelScope.launch {
            state.collect { if (it is ScreenState.Ready && !it.model.windowed) send(asked.get()) }
        }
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

    /** Event [key] made a task in the Inbox. */
    fun makeEventTask(key: String, untitled: String) = events.makeTask(key, untitled)

    override fun onCleared() {
        events.close()
        super.onCleared()
    }

    /**
     * The screen shows the core's items [lo] to before [hi]: when the window read doesn't hold them
     * with [SLACK] to spare, asks for one [AROUND] them. On the main thread: it only sends.
     */
    fun window(lo: Int, hi: Int) {
        val a = asked.get()
        val count = ((state.value as? ScreenState.Ready)?.model?.count ?: return).coerceAtLeast(0)
        if (a.first <= maxOf(0, lo - SLACK) && a.last + 1 >= minOf(count, hi + SLACK)) return
        val next = IntRange(maxOf(0, lo - AROUND), hi + AROUND - 1)
        if (asked.compareAndSet(a, next)) send(next)
    }

    private fun send(range: IntRange) {
        screens.send {
            JSONObject().put("feature", "screens").put("event", "window")
                .put("key", JSONObject(Route.Today.coreKey)).put("from", range.first).put("to", range.last + 1)
        }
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

        /** The first window: a phone's screens of rows, and some. */
        private const val FIRST = 60

        /** How far past the rows shown a window reads, and how close they may come to its edge. */
        private const val AROUND = 40
        private const val SLACK = 10
    }
}
