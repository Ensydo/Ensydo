package com.ensydo.nativeapp.screens.upcoming

import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.smart.PrefsSmartLookStore

/** The upcoming routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.upcomingRoutes() {
    on<Route.Upcoming> {
        UpcomingScreen(
            // Its look (View options, the Completed chip) is kept on this device (4jaNp1Lu).
            vm = LocalContext.current.let { context -> viewModel { UpcomingViewModel(vm.screens, PrefsSmartLookStore(context)) } },
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
            onDropDay = vm::dropDay,
        )
    }
}
