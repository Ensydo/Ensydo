package com.ensydo.nativeapp.screens.upcoming

import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope

/** The upcoming routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.upcomingRoutes() {
    on<Route.Upcoming> {
        UpcomingScreen(
            vm = viewModel { UpcomingViewModel(vm.screens) },
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
            onDropDay = vm::dropDay,
        )
    }
}
