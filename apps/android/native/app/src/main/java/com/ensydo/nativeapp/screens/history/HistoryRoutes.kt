package com.ensydo.nativeapp.screens.history

import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope

/** History's routes (Completed, Drafts, …), registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.historyRoutes() {
    // @feature:history.completed
    on<Route.Completed> {
        CompletedScreen(viewModel { CompletedViewModel(vm.screens) }, ui, onOpenTask, onCheck)
    }
    // @feature:history.drafts
    on<Route.Drafts> { DraftsScreen(viewModel { DraftsViewModel(vm.screens) }, ui) }
}
