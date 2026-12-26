package com.ensydo.nativeapp.screens.bins

import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope

/** The Archive and Trash routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.binRoutes() {
    on<Route.Bin> { route ->
        BinScreen(
            vm = viewModel { BinViewModel(vm.screens, route) },
            route = route,
            ui = ui,
            onOpenList = { id ->
                if (state.spaceId != id) vm.open(id)
                vm.nav.go(Route.List(id))
            },
            onRestore = { id -> vm.restoreList(route, id) },
            onRestoreTask = { id -> vm.restoreTask(id) },
            purging = vm.purging,
            onPurge = { kind, id -> vm.purgeLater(kind, id) },
            onEmpty = vm::emptyTrash,
        )
    }
}
