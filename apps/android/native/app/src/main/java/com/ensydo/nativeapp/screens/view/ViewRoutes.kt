package com.ensydo.nativeapp.screens.view

import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.UniffiNotesCore
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.screens.smart.KeptLook
import com.ensydo.nativeapp.screens.smart.PrefsSmartLookStore
import com.ensydo.nativeapp.screens.smart.SmartView
import com.ensydo.nativeapp.screens.smart.doneKey

/** The view routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.viewRoutes() {
    // @feature:views.anytime
    // @feature:views.someday
    on<Route.View> { route ->
        // @feature:notes.view
        if (route.kind == Route.ViewKind.Notes) {
            val context = LocalContext.current
            val notesVm = viewModel {
                ViewPageViewModel(vm.screens, route::keyOf, KeptLook(PrefsSmartLookStore(context), SmartView.Notes), tasksAdded = vm.addEnds.added, parse = ::notesModel, store = PrefsListStore(context))
            }
            NotesViewScreen(notesVm, vm.screens, route.tag, ui, onOpenTask, onCheck)
        } else ViewPageScreen(
            // Its look (View options, the Completed chip) is kept on this device (4jaNp1Lu).
            vm = LocalContext.current.let { context ->
                viewModel {
                    val kind = SmartView.of(route.kind)
                    ViewPageViewModel(vm.screens, route::keyOf, KeptLook(PrefsSmartLookStore(context), kind), tasksAdded = vm.addEnds.added, boardOf = { kind.boardKey(it) }, store = PrefsListStore(context))
                }
            },
            head = viewHead(route.kind),
            empty = viewEmpty(route.kind),
            tag = route.tag,
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
            onDropColumn = vm::dropColumn,
            smart = true,
        )
    }
    // A saved filter's page, with its description under its title (GiCPzQ4c).
    // @feature:notes.list-description
    on<Route.Filter> { route ->
        // Its look (View options, List or Board) is kept on this device, one for every saved filter
        // (the web's `configKind` `filter`; Sk7dTdLv); the Completed chip's, each filter its own.
        val context = LocalContext.current
        val filterVm = viewModel {
            ViewPageViewModel(
                vm.screens,
                { SmartView.Filter.key(it, route.id) },
                KeptLook(PrefsSmartLookStore(context), SmartView.Filter, doneKey(filterId = route.id)),
                tasksAdded = vm.addEnds.added,
                boardOf = { SmartView.Filter.boardKey(it, route.id) },
                store = PrefsListStore(context),
            )
        }
        // Its name as the core's model has it (`ViewScreen.name`), the board's while it's one.
        val asBoard = filterVm.showsBoard.collectAsState().value
        val name = if (asBoard) {
            (filterVm.board.collectAsState().value as? ScreenState.Ready)?.model?.let { it.name.orEmpty() }
        } else {
            (filterVm.state.collectAsState().value as? ScreenState.Ready)?.model?.let { it.name.orEmpty() }
        }
        // ⋮ offers its Edit and Delete while its page is on screen.
        // @feature:views.saved-filters
        DisposableEffect(ui, route.id, below) {
            if (!below) ui.filterShown = route.id
            onDispose { if (ui.filterShown == route.id) ui.filterShown = null }
        }
        val server = state.session?.server
        ViewPageScreen(
            vm = filterVm,
            head = filterHead(name, state.browse?.filters?.firstOrNull { it.id == route.id }?.icon),
            empty = filterEmpty(),
            tag = route.tag,
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
            onDropColumn = vm::dropColumn,
            onDescribe = { md, was -> vm.describeFilter(route.id, md, was) },
            notesCore = remember(server) { UniffiNotesCore(server.orEmpty()) },
            // Deleted elsewhere while open: the view before shows, as after an area's.
            below = below,
            onMissing = {
                vm.nav.leave(route)
            },
            // View options and a board (Sk7dTdLv), views.smart-board.
            smart = true,
        )
    }
}
