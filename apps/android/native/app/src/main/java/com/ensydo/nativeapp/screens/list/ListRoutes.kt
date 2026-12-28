package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.R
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
import com.ensydo.nativeapp.ui.headerLook
import com.ensydo.nativeapp.ui.listHead
import com.ensydo.nativeapp.ui.lucide.Inbox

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
    val head = if (route is Route.List && route.id != state.inboxId) state.browse?.place(route.id).let { listHead(it?.name ?: "List", it?.icon, it?.color) } else PageHead(stringResource(R.string.list_inbox), LucidePaths.Inbox, LocalColors.current.info)
    // One per list, in the route's own saved state: a list under another view keeps its place, and
    // another account's Inbox opens at its top.
    val listState = rememberSaveable(listId, saver = LazyListState.Saver) { LazyListState() }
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
        Page(head, ui, listState, Modifier.testTag(route.tag), flat = headerLook(), more = false) {}
    } else {
        // The page's list is the open one, so adding, the card and ticking follow it.
        LaunchedEffect(listId, state.spaceId, below) { if (!below && state.spaceId != listId) vm.open(listId) }
        val listVm = rememberListViewModel(vm, listId)
        ListPageScreen(
            vm = listVm,
            ui = ui,
            head = head,
            tag = route.tag,
            listState = listState,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
            below = below,
            onPainted = if (below) ({}) else vm::pagePainted,
            onDrop = { id, slot -> vm.dropTask(id, listId, slot) },
            onDescribe = { md, was -> vm.setListDescription(listId, md, was) },
            notesCore = remember(state.session?.server) { UniffiNotesCore(state.session?.server.orEmpty()) },
            // @feature:habits.in-list
            routines = viewModel { RoutineLayerViewModel(vm.screens, vm.shareAsks) },
            local = state.session == null || state.localProfile,
            // Deleted elsewhere: the view before shows, or the Inbox.
            onMissing = { if (route is Route.List) vm.nav.leave(route) },
        )
    }
}

/**
 * The view model of list [listId]'s page, in a store of its own that's cleared when the list
 * changes (another account's Inbox) or the route leaves the back stack, so its watch never outlives
 * it. Under another page it stays, so the list is there at once, where it was scrolled, when it's
 * back.
 */
@Composable
private fun rememberListViewModel(vm: AppViewModel, listId: String): ListViewModel {
    val context = LocalContext.current
    val store = remember { PrefsListStore(context) }
    val holder = viewModel { ListOwner() }
    val owner = remember(holder, listId) { holder.of(listId) }
    return viewModel(owner) { ListViewModel(vm.screens, listId, store, tasksAdded = vm.addEnds.added) }
}

/** Holds the store of a route's list, one list at a time. */
internal class ListOwner : ViewModel() {
    private var held: Pair<String, ViewModelStoreOwner>? = null

    fun of(listId: String): ViewModelStoreOwner {
        held?.let { (id, owner) ->
            if (id == listId) return owner
            owner.viewModelStore.clear()
        }
        val s = ViewModelStore()
        val owner = object : ViewModelStoreOwner { override val viewModelStore = s }
        held = listId to owner
        return owner
    }

    override fun onCleared() {
        held?.second?.viewModelStore?.clear()
    }
}
