package com.ensydo.nativeapp.screens.upcoming

import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.calendar.CalendarRangeStore
import com.ensydo.nativeapp.screens.calendar.CalendarRoutines
import com.ensydo.nativeapp.screens.calendar.CalendarViewModel
import com.ensydo.nativeapp.screens.smart.PrefsSmartLookStore
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.devOn

/** The upcoming routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.upcomingRoutes() {
    on<Route.Upcoming> {
        // Its look (View options, the Completed chip) is kept on this device (4jaNp1Lu).
        val upcoming = LocalContext.current.let { context -> viewModel { UpcomingViewModel(vm.screens, PrefsSmartLookStore(context), tasksAdded = vm.addEnds.added, store = PrefsListStore(context)) } }
        if (devOn(DevSwitches.BarTrial)) {
            val context = LocalContext.current.applicationContext
            CalendarRoutines { onRoutine ->
                UpcomingPlace(
                    parts = UpcomingPartStore.of(context),
                    vm = upcoming,
                    calendar = viewModel { CalendarViewModel(vm.screens, CalendarRangeStore.prefs(context)) },
                    ui = ui,
                    onOpenTask = onOpenTask,
                    onCheck = onCheck,
                    onDropDay = vm::dropDay,
                    onDropColumn = vm::dropColumn,
                    onAdd = { ui.newTaskAt(it) },
                    onRoutine = onRoutine,
                )
            }
        } else {
            UpcomingScreen(
                vm = upcoming,
                ui = ui,
                onOpenTask = onOpenTask,
                onCheck = onCheck,
                onDropDay = vm::dropDay,
                onDropColumn = vm::dropColumn,
            )
        }
    }
}
