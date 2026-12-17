package com.ensydo.nativeapp.screens.routines

import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.mapNotNull
import org.json.JSONObject

/** The Routines page: the core's `{"screen":"routines"}` (this device's default look). */
class RoutinesViewModel(screens: ScreenSource) : ScreenViewModel<RoutinesModel>(screens, Route.Routines.coreKey!!) {
    override fun parse(json: JSONObject) = RoutinesModel.parse(json)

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

    /** A routine's month while its details show: [month] (`YYYY-MM`), null for today's. */
    fun month(id: String, month: String?) = RoutineMonthViewModel(screens, id, month)
}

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
