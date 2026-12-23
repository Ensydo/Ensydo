package com.ensydo.nativeapp.screens.routines

import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope

/** The routines routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.routinesRoutes() {
    // `local`: the profile has no account (none, or a local profile's): Share says sharing needs
    // sync, and the core refuses one.
    on<Route.Routines> {
        // The view picked on this device (the web's `prefs.habitsViewPhone`).
        val app = LocalContext.current.applicationContext
        RoutinesScreen(viewModel { RoutinesViewModel(vm.screens, RoutinesViewStore.prefs(app)) }, viewModel { RoutineLayerViewModel(vm.screens, vm.shareAsks) }, ui, local = state.session == null || state.localProfile)
    }
}
