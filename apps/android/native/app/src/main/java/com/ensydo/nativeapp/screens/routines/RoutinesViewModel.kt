package com.ensydo.nativeapp.screens.routines

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenViewModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/** The Routines page: the core's `{"screen":"routines"}` (this device's default look). Its taps go through a [RoutineLayerViewModel]. */
class RoutinesViewModel(screens: ScreenSource) : ScreenViewModel<RoutinesModel>(screens, Route.Routines.coreKey!!) {
    override fun parse(json: JSONObject) = RoutinesModel.parse(json)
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

    /** The ⋯ menu's Move to a list…: its sheet while it's open, and the move ([list] null: Only me). */
    fun moveSheet(id: String, pick: MovePick?) = RoutineMoveViewModel(screens, id, pick)

    fun move(id: String, list: String?, mode: String) = screens.moveRoutine(id, list, mode)

    /** The day a sheet shows, while it's open. */
    fun day(id: String, date: String) = RoutineDayViewModel(screens, id, date)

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
