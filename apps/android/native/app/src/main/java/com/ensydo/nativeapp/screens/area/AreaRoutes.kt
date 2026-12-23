package com.ensydo.nativeapp.screens.area

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListViewModel
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.screens.routines.RoutineLayerViewModel
import kotlinx.coroutines.flow.map

/** The area routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.areaRoutes() {
    // @feature:areas.page
    on<Route.Area> { route ->
        // Its look (List or Board, View options) is kept on the device as a list's, by its list page.
        val context = LocalContext.current
        val store = remember { PrefsListStore(context) }
        val list = viewModel { ListViewModel(vm.screens, route.id, store, tasksAdded = vm.addEnds.added, boards = false) }
        val board = viewModel { AreaViewModel(vm.screens, route.id, list.look, list.state.map { (it as? ScreenState.Ready)?.model?.board == true }) }
        AreaScreen(
            list = list,
            board = board,
            ui = ui,
            listState = rememberLazyListState(),
            // The list goes on top of the area, so back returns to it.
            onOpenList = { id ->
                if (state.spaceId != id) vm.open(id)
                vm.nav.push(Route.List(id))
            },
            onOpenTask = onOpenTask,
            onCheck = onCheck,
            // @feature:areas.page
            onDrop = { id, slot -> vm.dropTask(id, route.id, slot) },
            // Gone while open: the Inbox shows, as after a list's Delete.
            below = below,
            routines = viewModel { RoutineLayerViewModel(vm.screens, vm.shareAsks) },
            local = state.session == null,
            onMissing = {
                state.inboxId?.let { if (state.spaceId != it) vm.open(it) }
                vm.nav.go(Route.Inbox)
            },
        )
    }
}
