package com.ensydo.nativeapp.screens.today

import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.screens.routines.RoutineLayerViewModel

/** The today routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.todayRoutes() {
    on<Route.Today> {
        TodayScreen(
            // The routines' fold is kept with the lists' folded sections.
            vm = LocalContext.current.let { context -> viewModel { TodayViewModel(vm.screens, PrefsListStore(context)) } },
            // @feature:habits.today-strip
            routines = viewModel { RoutineLayerViewModel(vm.screens, vm.shareAsks) },
            local = state.session == null,
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
            onDrop = vm::dropToday,
        )
    }
}
