package com.ensydo.nativeapp.screens.routines

import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenViewModel
import org.json.JSONObject

/** The Routines page: the core's `{"screen":"routines"}` (this device's default look). */
class RoutinesViewModel(screens: ScreenSource) : ScreenViewModel<RoutinesModel>(screens, Route.Routines.coreKey!!) {
    override fun parse(json: JSONObject) = RoutinesModel.parse(json)
}

/** A routine's details: the core's `{"screen":"routine","id":…}`, watched while its sheet is open. */
class RoutineViewModel(screens: ScreenSource, id: String) : ScreenViewModel<RoutineDetailsModel>(screens, key(id)) {
    override fun parse(json: JSONObject) = RoutineDetailsModel.parse(json)

    companion object {
        fun key(id: String): String = JSONObject().put("screen", "routine").put("id", id).toString()
    }
}
