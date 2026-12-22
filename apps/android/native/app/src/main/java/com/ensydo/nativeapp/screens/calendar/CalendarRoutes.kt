package com.ensydo.nativeapp.screens.calendar

import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.routines.RoutineLayer
import com.ensydo.nativeapp.screens.routines.RoutineLayerViewModel
import com.ensydo.nativeapp.screens.routines.Taps

/** The calendar routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.calendarRoutes() {
    on<Route.Calendar> {
        // @feature:calendar.routine-rings
        // A day's ring checks its routines in: the sheets a check-in asks with and its toast
        // are the routines' layer, as on Today.
        val context = LocalContext.current
        val routines = viewModel { RoutineLayerViewModel(vm.screens, vm.shareAsks) }
        var open by rememberSaveable { mutableStateOf<String?>(null) }
        Box(Modifier.fillMaxSize()) {
            CalendarScreen(
                viewModel { CalendarViewModel(vm.screens, CalendarRangeStore.prefs(context.applicationContext)) },
                onAdd = { ui.newTaskAt(it) },
                onOpen = onOpenTask,
                onRoutine = { id, date, ring -> routines.checkin(id, date, if (ring) Taps.ring() else Taps.day()) },
            )
            RoutineLayer(routines, ui, open, { open = it }, state.session == null)
        }
    }
}
