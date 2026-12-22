package com.ensydo.nativeapp.screens.today

import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.screens.routines.RoutineLayerViewModel
import com.ensydo.nativeapp.screens.smart.PrefsSmartLookStore

/** The today routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.todayRoutes() {
    on<Route.Today> {
        TodayScreen(
            // The routines' fold is kept with the lists' folded sections; Today's look on this device (4jaNp1Lu).
            vm = LocalContext.current.let { context -> viewModel { TodayViewModel(vm.screens, PrefsListStore(context), PrefsSmartLookStore(context)) } },
            // @feature:habits.today-strip
            routines = viewModel { RoutineLayerViewModel(vm.screens, vm.shareAsks) },
            local = state.session == null,
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
        )
    }
}
