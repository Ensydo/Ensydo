package com.ensydo.nativeapp.screens.routines

import android.content.Context
import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.ScreenViewModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

/**
 * The Routines page: the core's `{"screen":"routines"}` with this device's view in its look
 * (`{"look":{"view":"week"}}`; the web's `prefs.habitsViewPhone`), kept in [views]. A new view is
 * a new key, watched instead of the last; the last model stays until the new one's arrives (its
 * own [RoutinesModel.view] says what it was filled for). Its taps go through a [RoutineLayerViewModel].
 */
class RoutinesViewModel(
    private val screens: ScreenSource,
    private val views: RoutinesViewStore = RoutinesViewStore.None,
) : ViewModel() {
    private val _view = MutableStateFlow<RoutinesView?>(null)

    /** The view picked on this device; null until it's read. */
    val view: StateFlow<RoutinesView?> = _view.asStateFlow()

    private val _state = MutableStateFlow<ScreenState<RoutinesModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<RoutinesModel>> = _state.asStateFlow()

    init {
        viewModelScope.launch(Dispatchers.Default) {
            // Read off the main thread; a view picked meanwhile wins.
            _view.compareAndSet(null, runCatching { views.load() }.getOrDefault(RoutinesView.Table))
            _view.filterNotNull().distinctUntilChanged().collectLatest { show(key(it)) }
        }
    }

    /** Watches [key] while it's the view's, reading its model at each change. */
    private suspend fun show(key: String) {
        val changes = MutableStateFlow(0L)
        val watch = screens.watch(key) { changes.update { it + 1 } }
        try {
            changes.collectLatest {
                val json = screens.read(key)?.let(::JSONObject)
                val next = try {
                    when (json?.optString("screen")) {
                        null, "loading" -> null
                        "missing" -> ScreenState.Missing
                        else -> ScreenState.Ready(RoutinesModel.parse(json))
                    }
                } catch (e: JSONException) {
                    Log.w(TAG, "the routines page's model didn't parse: ${e::class.simpleName}")
                    ScreenState.Failed
                }
                // Nothing yet for a new key: the last model stays.
                if (next != null) _state.value = next
            }
        } finally {
            watch.close()
        }
    }

    /** The view switch: shows [view] and keeps it on this device. */
    fun setView(view: RoutinesView) {
        if (_view.value == view) return
        _view.value = view
        viewModelScope.launch(Dispatchers.IO) { runCatching { views.save(view) } }
    }

    companion object {
        private const val TAG = "EnsydoRoutines"

        /** The page's key for [view] (the table's is the route's own). */
        fun key(view: RoutinesView): String = JSONObject().put("screen", "routines")
            .apply { if (view != RoutinesView.Table) put("look", JSONObject().put("view", view.core)) }
            .toString()
    }
}

/** Where this device keeps the Routines page's view (the web's `ensydo:habits-view-phone`, not synced). Read and written off the main thread. */
interface RoutinesViewStore {
    fun load(): RoutinesView

    fun save(view: RoutinesView)

    /** Keeps nothing: the table (a test, a preview). */
    object None : RoutinesViewStore {
        override fun load() = RoutinesView.Table

        override fun save(view: RoutinesView) = Unit
    }

    companion object {
        /** The app's SharedPreferences. */
        fun prefs(context: Context): RoutinesViewStore = object : RoutinesViewStore {
            private val prefs by lazy { context.getSharedPreferences("routines", Context.MODE_PRIVATE) }

            override fun load() = RoutinesView.of(prefs.getString("view", null))

            override fun save(view: RoutinesView) {
                prefs.edit().putString("view", view.core).apply()
            }
        }
    }
}

/**
 * What a page with routines on it does with them ([RoutineLayer]): check-ins and how they ended,
 * a routine's details and their ⋯ menu, Move, Share and Join. The Routines page's, a list's and
 * Today's: each has its own, scoped to its route.
 */
class RoutineLayerViewModel(internal val screens: ScreenSource, shareAsks: ShareAsks? = null) : ViewModel() {
    /** Share's asks: the app's one queue ([ShareAsks]), else this view model's own (a test's). */
    private val shareAsks = shareAsks ?: ShareAsks(screens, viewModelScope)

    /** How check-ins ended: the sheets to open and the toasts to show (parsed off the main thread). */
    val checkins: Flow<CheckinEnd> = screens.checkins.mapNotNull(CheckinEnd::parse).flowOn(Dispatchers.Default)

    /** A tap on routine [id]'s [date]: the core works out what it writes. */
    fun checkin(id: String, date: String, tap: Tap) = screens.checkin(id, date, tap)

    /** The ⋯ menu's Archive, Restore and Delete, and their toasts' Undo. */
    fun set(id: String, set: RoutineSet) = screens.setRoutine(id, set)

    /** A category heading's write (Add category, its ⋯ menu, its name field) and a delete's Undo: the core works out the order. */
    // @feature:habits.categories
    fun category(act: CategoryAct) = screens.categoryAct(act)

    /** The Routines page's category headings: which ⋯ is open and which name is being typed, kept across rotation. */
    val categories = CategoryMenus(::category)

    /** The categories this page added (the core's new ids), parsed off the main thread: the page opens their names to type. */
    val categoriesAdded: Flow<String> = screens.checkins.mapNotNull { (CheckinEnd.parse(it) as? CheckinEnd.CategoryAdded)?.id }.flowOn(Dispatchers.Default)

    /** The ⋯ menu's Move to a list…: its sheet while it's open, and the move ([list] null: Only me). */
    fun moveSheet(id: String, pick: MovePick?) = RoutineMoveViewModel(screens, id, pick)

    fun move(id: String, list: String?, mode: String) = screens.moveRoutine(id, list, mode)

    /** The day a sheet shows, while it's open. */
    fun day(id: String, date: String) = RoutineDayViewModel(screens, id, date)

    private val _adds = MutableSharedFlow<DayAsk>(extraBufferCapacity = 1)

    /** The Add sheets asked for from the page (a hold on a check), for the layer to open. */
    val adds: Flow<DayAsk> = _adds.asSharedFlow()

    /** Opens routine [id]'s Add sheet for [date] (a hold on a card's or a line's check). */
    fun add(id: String, date: String) {
        _adds.tryEmit(DayAsk(id, date, DaySheet.Add))
    }

    /** How Share ended, and its asks answered (parsed off the main thread). */
    val shares: Flow<ShareEnd> = screens.checkins.mapNotNull(ShareEnd::parse).flowOn(Dispatchers.Default)

    /** What Share asked about (a key that changed, an address with no account), in order: the first one's dialog shows. Kept across rotation. */
    val asks: StateFlow<List<ShareAsk>> get() = shareAsks.asks

    private val _draft = MutableStateFlow<ShareDraft?>(null)

    /** The open Share sheet's picks, way and In a list's pick (null: none open). Kept across rotation. */
    val draft: StateFlow<ShareDraft?> = _draft.asStateFlow()

    /** The Share sheet of routine [id] opens (as it was, when it's that one's already). */
    fun openShare(id: String) = _draft.update { d -> d?.takeIf { it.id == id } ?: ShareDraft(id) }

    /** The open Share sheet's draft changes. */
    fun editShare(change: (ShareDraft) -> ShareDraft) = _draft.update { d -> d?.let(change) }

    /** The Share sheet closes: the next one starts afresh. */
    fun closeShare() = _draft.update { null }

    /** A routine's Share sheet for these picks and mode while it shows. */
    fun shareSheet(id: String, picks: List<SharePick>?, mode: String?) = RoutineShareViewModel(screens, id, picks, mode)

    /** Share, as the sheet is: [local] when the profile has no account. */
    fun share(id: String, picks: List<SharePick>, mode: String, widen: Boolean, local: Boolean) = screens.shareRoutine(id, picks, mode, widen, local)

    /** The first ask answered: [yes] sends the invitation again (trusted or emailed); either way the next one shows. */
    fun answer(ask: ShareAsk, yes: Boolean) = shareAsks.answer(ask, yes)

    /** A routine's month while its details show: [month] (`YYYY-MM`), null for today's. */
    fun month(id: String, month: String?) = RoutineMonthViewModel(screens, id, month)

    /** A routine's details while its sheet shows. */
    fun details(id: String) = RoutineViewModel(screens, id)

    /** Join (or leave) an Each-of-us routine (`joinHabit`): the core writes it. */
    // @feature:habits.in-list
    fun join(id: String, join: Boolean = true) {
        val now = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "routine").put("event", "join").put("id", id).put("join", join).put("now", now) }
    }
}

/** The open Share sheet of routine [id]: its [picks], the [way] picked (null: the core's `opens`) and In a list's [place]. */
@androidx.compose.runtime.Immutable
data class ShareDraft(val id: String, val picks: SharePicks = SharePicks(), val way: ShareWay? = null, val place: MovePick? = null)

/** A routine's month calendar: the core's `{"screen":"routineMonth","id":…,"month":…}`. */
class RoutineMonthViewModel(screens: ScreenSource, id: String, month: String?) : ScreenViewModel<RoutineMonthModel>(screens, key(id, month)) {
    override fun parse(json: JSONObject) = RoutineMonthModel.parse(json)

    companion object {
        fun key(id: String, month: String?): String = JSONObject().put("screen", "routineMonth").put("id", id)
            .apply { if (month != null) put("month", month) }.toString()
    }
}

/** A routine's details: the core's `{"screen":"routine","id":…}`, watched while its sheet is open. */
class RoutineViewModel(screens: ScreenSource, id: String) : ScreenViewModel<RoutineDetailsModel>(screens, key(id)) {
    override fun parse(json: JSONObject) = RoutineDetailsModel.parse(json)

    companion object {
        fun key(id: String): String = JSONObject().put("screen", "routine").put("id", id).toString()
    }
}

/**
 * Share's asks (a key that changed, an address with no account), queued once for the app: every
 * page with routines has a [RoutineLayerViewModel], and those of the pages under the top one live
 * on, so each keeping its own queue would ask again, and a second Yes would invite twice. The
 * app's view model holds the one ([com.ensydo.nativeapp.AppViewModel.shareAsks]), collecting in
 * [scope] from the start, so no Share's end is missed.
 */
class ShareAsks(private val screens: ScreenSource, scope: CoroutineScope) {
    private val _asks = MutableStateFlow(listOf<ShareAsk>())

    /** In order: the first one's dialog shows. */
    val asks: StateFlow<List<ShareAsk>> = _asks.asStateFlow()

    init {
        scope.launch {
            screens.checkins.mapNotNull(ShareEnd::parse).flowOn(Dispatchers.Default).collect { end ->
                if (end.asks.isNotEmpty()) _asks.update { it + end.asks }
            }
        }
    }

    /** The first ask answered: [yes] sends the invitation again (trusted or emailed); either way the next one shows. */
    fun answer(ask: ShareAsk, yes: Boolean) {
        var was = false
        _asks.update { all ->
            was = all.firstOrNull() == ask
            if (was) all.drop(1) else all
        }
        // Answered once: a second tap on a dialog that's going doesn't send it again.
        if (yes && was) screens.answer(ask)
    }
}
