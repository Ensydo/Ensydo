package com.ensydo.nativeapp.screens.today

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.DoneKind
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListFilter
import com.ensydo.nativeapp.screens.tickAtDayEnd
import com.ensydo.nativeapp.screens.calendar.CalendarEventModel
import com.ensydo.nativeapp.screens.calendar.EventHold
import com.ensydo.nativeapp.screens.list.KeptFold
import com.ensydo.nativeapp.screens.list.KeptFolds
import com.ensydo.nativeapp.screens.list.ListStore
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.smart.KeptLook
import com.ensydo.nativeapp.screens.smart.LookedScreen
import com.ensydo.nativeapp.screens.smart.SmartBoardModel
import com.ensydo.nativeapp.screens.smart.SmartLookStore
import com.ensydo.nativeapp.screens.smart.SmartView
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import com.ensydo.nativeapp.screens.list.ListLook
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/**
 * Today (the reference screen: apps/android/native/AGENTS.md, "How to build a screen"): the
 * core's Today model, parsed off the main thread into [TodayModel] snapshots. Ticking a task goes
 * through the app's write ([onCheck], the same as a list's), and the core's next model shows it.
 * When the day the core named ends, or one of the day's events does, it sends the core a `tick`,
 * so Today moves on (to the next day, or the event drawn past).
 *
 * Its look (View options, the Completed chip) is this device's ([SmartLookStore], 4jaNp1Lu) and
 * travels in the screen's key ([LookedScreen]): a new look is a new key. Read by windows as a list
 * is (`screens/window.rs`): the core hands the rows of the window asked for ([window]) and its
 * parts' counts, so a change costs the same with 20,000 tasks due today as with 20.
 */
class TodayViewModel(
    private val screens: ScreenSource,
    private val store: ListStore? = null,
    looks: SmartLookStore? = null,
    io: CoroutineDispatcher = Dispatchers.IO,
    /** The new tasks' ids, as their adds end (the app's `AddEnds.added`): kept shown while filtering. */
    tasksAdded: Flow<String> = emptyFlow(),
) : ViewModel() {
    private val io = io.limitedParallelism(1)

    private val screen = LookedScreen(
        viewModelScope, screens, Route.Today::keyOf, looks?.let { KeptLook(it, SmartView.Today) }, io, { TodayModel.parse(it) }, { it.count }, tasksAdded,
        boardOf = { SmartView.Today.boardKey(it) },
    )

    val state: StateFlow<ScreenState<TodayModel>> = screen.state

    /** The look the key carries now (its filter's query is what's typed in the page filter). */
    val look: StateFlow<ListLook?> = screen.look

    /** The view as a board, while View options' Layout says so (Sk7dTdLv): the core's columns. */
    // @feature:views.smart-board
    val board: StateFlow<ScreenState<SmartBoardModel>> = screen.board

    /** The board's shown, not the list (a look kept as one). */
    // @feature:views.smart-board
    val showsBoard: StateFlow<Boolean> = screen.showsBoard


    /** View options' Layout: `list` or `board`, kept on this device. */
    // @feature:views.smart-board
    fun setLayout(layout: String) = screen.setLayout(layout)

    /** View options' Column width as dragged, till the board has it (a tablet's; phones page through columns). */
    // @feature:board.column-width
    val columnWidth: StateFlow<Int?> = screen.columnWidth

    // @feature:board.column-width
    fun dragColumnWidth(width: Int) = screen.dragColumnWidth(width)

    // @feature:board.column-width
    fun setColumnWidth(width: Int) = screen.setColumnWidth(width)

    /** The board's Completed chip: its completed tasks in its columns or not. */
    // @feature:views.smart-board
    fun showDone(show: Boolean) = screen.showDone(show)

    /** What's typed in the page filter: in the key's look, never kept on the device. */
    // @feature:views.page-filter
    fun setQuery(query: String) = screen.setQuery(query)

    /** The Schedule's block folded: `schedule:today` in the same folded keys (the web's `ScheduleBlock`). */
    // @feature:calendars.events-in-today
    val scheduleFold = KeptFold(store, SCHEDULE_FOLD, viewModelScope, this.io)

    /** The groups folded away ([TodayModel.foldKey]), in the same folded keys (the web's `TaskGroups`). */
    // @feature:views.sort-group
    val folds = KeptFolds(store, viewModelScope, this.io)

    private val _routinesFolded = MutableStateFlow(false)

    /** The routines' block is folded: `habits:today` in the folded keys the list pages keep too (`ListHabits.svelte`). */
    val routinesFolded: StateFlow<Boolean> = _routinesFolded.asStateFlow()

    init {
        viewModelScope.tickAtDayEnd(screens, combine(state, board, showsBoard) { s, b, asBoard ->
            // As a board, the board's day (Sk7dTdLv); else the list's.
            if (asBoard) (b as? ScreenState.Ready)?.model?.nextTickAt else (s as? ScreenState.Ready)?.model?.nextTickAt
        })
        if (store != null) viewModelScope.launch(this.io) { _routinesFolded.value = ROUTINES_FOLD in store.folded() }
    }

    /** A View options choice; null: Reset (the core's defaults for Today). */
    // @feature:views.options
    fun setView(view: ViewConfig?) = screen.setView(view)

    /** The Completed chip's next stop. */
    fun cycleDone() = screen.cycleDone()

    /** How completed tasks show (Completed's heading tapped: off). */
    fun setDoneMode(mode: DoneMode) = screen.setDoneMode(mode)

    /** A filter chip's choice (tags, people): the session's, never kept on the device. */
    // @feature:tags.filter
    fun setFilter(change: (ListFilter) -> ListFilter) = screen.setFilter(change)

    /** The filter bar's Reset. */
    // @feature:tags.filter
    fun resetFilter() = screen.reset()

    /** The Tags sheet opened or closed: the model has every tag only while it's open. */
    // @feature:tags.filter
    fun allTags(open: Boolean) = screen.allTags(open)

    // @feature:tasks.wont-do
    fun doneKind(kind: DoneKind) = screen.doneKind(kind)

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

    /** The screen shows the core's items [lo] to before [hi] (on the main thread: it only sends). */
    fun window(lo: Int, hi: Int) = screen.window(lo, hi)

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

        /** Today's Schedule's fold key (the web's `schedule:today`). */
        const val SCHEDULE_FOLD = "schedule:today"
    }
}
