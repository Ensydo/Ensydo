package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.ui.headerLook
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.UniffiNotesCore
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.routines.RoutineLayerViewModel
import com.ensydo.nativeapp.ui.ListScreen
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.Place
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.pageHead

/** The Inbox and list routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.listRoutes() {
    on<Route.Inbox> { route -> ListRoute(route) }
    on<Route.List> { route -> ListRoute(route) }
}

/** The Inbox or a list: its page, once the core has named the list. */
@Composable
private fun RouteScope.ListRoute(route: Route) {
    // The list's id: the route's, or the Inbox's once the core's Browse named it.
    val listId = if (route is Route.List) route.id else state.inboxId
    val head = if (route is Route.List) pageHead(state, Place.Inbox) else PageHead("Inbox", LucidePaths.Inbox, LocalColors.current.info)
    if (state.phase != Phase.Ready) {
        ListScreen(
            state = state,
            ui = ui,
            place = Place.Inbox,
            listState = listState,
            onSignIn = onSignIn,
        )
    } else if (listId == null) {
        // The Inbox isn't named yet: the page's frame until it is.
        Page(head, ui, listState, Modifier.testTag(route.tag), flat = headerLook()) {}
    } else {
        // The page's list is the open one, so adding, the card and ticking follow it.
        LaunchedEffect(listId, state.spaceId) { if (state.spaceId != listId) vm.open(listId) }
        val listVm = rememberListViewModel(vm, listId)
        ListPageScreen(
            vm = listVm,
            ui = ui,
            head = head,
            tag = route.tag,
            listState = listState,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
            onPainted = vm::pagePainted,
            onDrop = { id, slot -> vm.dropTask(id, listId, slot) },
            onDescribe = { md -> vm.setListDescription(listId, md) },
            notesCore = remember(state.session?.server) { UniffiNotesCore(state.session?.server.orEmpty()) },
            // @feature:habits.in-list
            routines = viewModel { RoutineLayerViewModel(vm.screens, vm.shareAsks) },
            local = state.session == null,
        )
    }
}

/**
 * The view model of list [listId]'s page, in a store of its own that's cleared when the list
 * changes (another account's Inbox) or the page leaves, so its watch never outlives it.
 */
@Composable
private fun rememberListViewModel(vm: AppViewModel, listId: String): ListViewModel {
    val context = LocalContext.current
    val store = remember { PrefsListStore(context) }
    val owner = remember(listId) {
        val s = ViewModelStore()
        object : ViewModelStoreOwner { override val viewModelStore = s }
    }
    DisposableEffect(owner) { onDispose { owner.viewModelStore.clear() } }
    return viewModel(owner) { ListViewModel(vm.screens, listId, store) }
}
