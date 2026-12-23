package com.ensydo.nativeapp.screens.area

import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.screens.routines.RoutineLayerViewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.ui.lucide.Inbox

/** The area routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.areaRoutes() {
    // @feature:areas.page
    on<Route.Area> { route ->
        AreaScreen(
            // Its look (List or Board, View options) is kept on the device as a list's.
            vm = LocalContext.current.let { context -> viewModel { AreaViewModel(vm.screens, route.id, PrefsListStore(context)) } },
            ui = ui,
            // The list goes on top of the area, so back returns to it.
            onOpenList = { id ->
                if (state.spaceId != id) vm.open(id)
                vm.nav.push(Route.List(id))
            },
            onOpenTask = onOpenTask,
            onCheck = onCheck,
            // Gone while open: the Inbox shows, as after a list's Delete.
            below = below,
            // @feature:areas.board
            routines = viewModel { RoutineLayerViewModel(vm.screens, vm.shareAsks) },
            local = state.session == null,
            onMissing = {
                state.inboxId?.let { if (state.spaceId != it) vm.open(it) }
                vm.nav.go(Route.Inbox)
            },
        )
    }
}
