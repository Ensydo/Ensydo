package com.ensydo.nativeapp.screens.view

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.DoneKind
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.KeptFolds
import com.ensydo.nativeapp.screens.list.ListFilter
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.ListStore
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.smart.KeptLook
import com.ensydo.nativeapp.screens.smart.LookedScreen
import com.ensydo.nativeapp.screens.smart.SmartBoardModel
import com.ensydo.nativeapp.screens.smart.lookKey
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.emptyFlow
import org.json.JSONObject

/**
 * A view (the core's `{"screen":"view",…}` key: a tag's, Anytime, Someday, later a saved filter)
 * read by windows as Upcoming is ([com.ensydo.nativeapp.screens.upcoming.UpcomingViewModel],
 * `screens/window.rs`): the core publishes the groups and the rows of the window asked for, so a
 * change costs the same with 20,000 tasks in it as with 200. The window is asked for before the
 * screen is shown; [window] moves it as the page scrolls. Parsing runs off the main thread;
 * ticking goes through the app's write. Anytime's and Someday's look (View options, the
 * Completed chip) is this device's ([kept], 4jaNp1Lu) and travels in the key ([keyOf]); a tag's
 * view has a key of its own and no look kept. What's typed in the page filter rides in the look
 * on every view ([setQuery]).
 */
class ViewPageViewModel(
    screens: ScreenSource,
    keyOf: (ListLook) -> String,
    kept: KeptLook? = null,
    io: CoroutineDispatcher = Dispatchers.IO,
    /** The new tasks' ids, as their adds end (the app's `AddEnds.added`): kept shown while filtering. */
    tasksAdded: Flow<String> = emptyFlow(),
    /** The core's key for the view as a board ([com.ensydo.nativeapp.screens.smart.SmartView.boardKey]); null: never one. */
    boardOf: ((ListLook) -> String)? = null,
    /** Its model from the core's (the Notes view's is a screen of its own: [notesModel]). */
    parse: (JSONObject) -> ViewPageModel = ViewPageModel::parse,
    /** This device's folded keys (its groups'); null: kept on this page only. */
    store: ListStore? = null,
) : ViewModel() {
    /**
     * A view with a key of its own and no look kept (a tag's, a saved filter's): [key] carries
     * only the page filter's look, for the session.
     */
    constructor(screens: ScreenSource, key: String, tasksAdded: Flow<String> = emptyFlow()) :
        this(screens, { look -> lookKey(JSONObject(key), look) }, tasksAdded = tasksAdded)

    private val screen = LookedScreen(viewModelScope, screens, keyOf, kept, io, parse, { it.count }, tasksAdded, boardOf)

    val state: StateFlow<ScreenState<ViewPageModel>> = screen.state

    /** The groups folded away ([ViewPageModel.foldKey]), in this device's folded keys (the web's `TaskGroups`). */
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

    /** The page shows the core's items [lo] to before [hi] (on the main thread: it only sends). */
    fun window(lo: Int, hi: Int) = screen.window(lo, hi)

    /** A View options choice; null: Reset (the core's defaults for the view). */
    // @feature:views.options
    fun setView(view: ViewConfig?) = screen.setView(view)

    /** The Completed chip's next stop. */
    fun cycleDone() = screen.cycleDone()

    /** How completed tasks show (the Completed heading's tap: off). */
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
}
