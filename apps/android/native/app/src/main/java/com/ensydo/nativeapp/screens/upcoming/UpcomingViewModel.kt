package com.ensydo.nativeapp.screens.upcoming

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.calendar.CalendarEventModel
import com.ensydo.nativeapp.screens.calendar.EventHold
import com.ensydo.nativeapp.screens.list.DoneKind
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListFilter
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.smart.KeptLook
import com.ensydo.nativeapp.screens.smart.LookedScreen
import com.ensydo.nativeapp.screens.smart.SmartBoardModel
import com.ensydo.nativeapp.screens.smart.SmartLookStore
import com.ensydo.nativeapp.screens.smart.SmartView
import com.ensydo.nativeapp.screens.tickAtDayEnd
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import com.ensydo.nativeapp.screens.list.KeptFold
import com.ensydo.nativeapp.screens.list.KeptFolds
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.ListStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.combine

/**
 * Upcoming over the core's Upcoming screen, read by windows as a list is (`screens/window.rs`,
 * [LookedScreen]): the core publishes the groups and the rows of the window asked for, so a change
 * costs the same with 20,000 tasks coming up as with 200. The window is asked for before the
 * screen is shown, so the first model is one already; [window] moves it as the page scrolls.
 * Parsing runs off the main thread; ticking goes through the app's write, as on a list. Its look
 * (View options, the Completed chip) is this device's ([SmartLookStore], 4jaNp1Lu) and travels in
 * the key. When one of the week's events ends, or the day does, it sends the core a `tick` (the
 * core's `nextChangeAt`), so the Schedule moves on.
 */
class UpcomingViewModel(
    private val screens: ScreenSource,
    looks: SmartLookStore? = null,
    io: CoroutineDispatcher = Dispatchers.IO,
    /** The new tasks' ids, as their adds end (the app's `AddEnds.added`): kept shown while filtering. */
    tasksAdded: Flow<String> = emptyFlow(),
    /** This device's folded keys (the Schedule's fold); null: kept on this page only. */
    store: ListStore? = null,
) : ViewModel() {
    private val screen = LookedScreen(
        viewModelScope, screens, Route.Upcoming::keyOf, looks?.let { KeptLook(it, SmartView.Upcoming) }, io, { UpcomingModel.parse(it) }, { it.count }, tasksAdded,
        boardOf = { SmartView.Upcoming.boardKey(it) },
    )

    val state: StateFlow<ScreenState<UpcomingModel>> = screen.state

    /** The Schedule's block folded: `schedule:upcoming` in the folded keys (the web's `ScheduleBlock`). */
    // @feature:calendars.events-in-today
    val scheduleFold = KeptFold(store, SCHEDULE_FOLD, viewModelScope, io)

    /** The groups folded away ([UpcomingModel.foldKey]), in the same folded keys (the web's `TaskGroups`). */
    // @feature:views.sort-group
    val folds = KeptFolds(store, viewModelScope, io)

    /** The look the key carries now (its filter's query is what's typed in the page filter). */
    val look: StateFlow<ListLook?> = screen.look

    /** The view as a board, while View options' Layout says so (Sk7dTdLv): the core's columns. */
    // @feature:views.smart-board
    val board: StateFlow<ScreenState<SmartBoardModel>> = screen.board

    /** The board's shown, not the list (a look kept as one). */
    // @feature:views.smart-board
    val showsBoard: StateFlow<Boolean> = screen.showsBoard

    /** The core's today, of the list or the board, whichever is shown; null before it's there. */
    val today: String?
        get() = if (showsBoard.value) {
            (board.value as? ScreenState.Ready)?.model?.today?.ifEmpty { null }
        } else {
            (state.value as? ScreenState.Ready)?.model?.today
        }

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

    init {
        viewModelScope.tickAtDayEnd(screens, combine(state, board, showsBoard) { s, b, asBoard ->
            // As a board, the board's day (Sk7dTdLv); else the list's.
            if (asBoard) (b as? ScreenState.Ready)?.model?.nextTickAt else (s as? ScreenState.Ready)?.model?.events?.nextChangeAt
        })
    }

    /** The event whose details are open over the Schedule. */
    private val events = EventHold(screens, viewModelScope)

    /** Event [key]'s details (the core's `calendarEvent` screen), watched until [releaseEvent]. */
    // @feature:calendars.events-in-today
    fun holdEvent(key: String): StateFlow<ScreenState<CalendarEventModel>> = events.hold(key)

    fun releaseEvent(key: String) = events.release(key)

    /** Event [key] made a task in the Inbox. */
    fun makeEventTask(key: String, untitled: String) = events.makeTask(key, untitled)

    /** The page shows the core's items [lo] to before [hi] (on the main thread: it only sends). */
    fun window(lo: Int, hi: Int) = screen.window(lo, hi)

    /** A View options choice; null: Reset (the core's defaults for Upcoming). */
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

    override fun onCleared() {
        events.close()
    }

    companion object {
        /** Upcoming's Schedule's fold key (the web's `schedule:upcoming`). */
        const val SCHEDULE_FOLD = "schedule:upcoming"
    }
}
