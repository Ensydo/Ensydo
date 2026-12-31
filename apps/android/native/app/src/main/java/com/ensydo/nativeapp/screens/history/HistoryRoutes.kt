package com.ensydo.nativeapp.screens.history

import androidx.compose.runtime.remember
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.nav.listRoute
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.updates.FeedActions

/** History's routes (Completed, Drafts, Activity, …), registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.historyRoutes() {
    // @feature:history.completed
    on<Route.Completed> {
        CompletedScreen(viewModel { CompletedViewModel(vm.screens) }, ui, onOpenTask, onCheck)
    }
    // @feature:history.week
    on<Route.Week> {
        WeekScreen(viewModel { WeekViewModel(vm.screens) }, ui, onOpenTask, onLetGo = { t, series -> vm.wontDo(t.id, series) })
    }
    // @feature:history.drafts
    on<Route.Drafts> { DraftsScreen(viewModel { DraftsViewModel(vm.screens) }, ui) }
    // @feature:history.activity
    on<Route.Activity> {
        val model = viewModel { ActivityViewModel(vm.screens) }
        val actions = remember(model) {
            ActivityActions(
                feed = FeedActions(
                    onOpenTask = onOpenTask,
                    onCheck = onCheck,
                    // A list in the trash opens the Trash, as the web's.
                    onOpenList = { l -> vm.nav.go(if (l.trashed) Route.Trash else listRoute(l.id, state.inboxId)) },
                ),
                onPerson = model::person,
                onList = model::list,
                onKind = model::kind,
                onAll = model::all,
                onQuery = model::query,
                onClear = model::clear,
                onMore = model::more,
            )
        }
        ActivityScreen(model, ui, actions)
    }
}
