package com.ensydo.nativeapp.screens.view

import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.UniffiNotesCore
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.ScreenState

/** The view routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.viewRoutes() {
    // @feature:views.anytime
    // @feature:views.someday
    on<Route.View> { route ->
        ViewPageScreen(
            vm = viewModel { ViewPageViewModel(vm.screens, route.coreKey) },
            head = viewHead(route.kind),
            empty = viewEmpty(route.kind),
            tag = route.tag,
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
        )
    }
    // A saved filter's page, with its description under its title (GiCPzQ4c).
    // @feature:notes.list-description
    on<Route.Filter> { route ->
        val filterVm = viewModel { ViewPageViewModel(vm.screens, route.coreKey) }
        // Its name as the core's model has it (`ViewScreen.name`).
        val name = (filterVm.state.collectAsState().value as? ScreenState.Ready)?.model?.let { it.name.orEmpty() }
        val server = state.session?.server
        ViewPageScreen(
            vm = filterVm,
            head = filterHead(name),
            empty = filterEmpty(name),
            tag = route.tag,
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
            onDescribe = { md -> vm.describeFilter(route.id, md) },
            notesCore = remember(server) { UniffiNotesCore(server.orEmpty()) },
            // Deleted elsewhere while open: the Inbox shows, as after an area's.
            below = below,
            onMissing = {
                state.inboxId?.let { if (state.spaceId != it) vm.open(it) }
                vm.nav.go(Route.Inbox)
            },
        )
    }
}
