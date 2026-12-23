package com.ensydo.nativeapp.screens.updates

import androidx.compose.runtime.remember
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.nav.listRoute
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.reminders.ReminderActions

/** Updates › For you's route, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.updatesRoutes() {
    // @feature:updates.for-you
    on<Route.Updates> {
        val model = viewModel { UpdatesViewModel(vm.screens) }
        val actions = remember(model) {
            UpdatesActions(
                feed = FeedActions(
                    onOpenTask = onOpenTask,
                    onCheck = onCheck,
                    // A list in the trash opens the Trash, as the web's.
                    onOpenList = { l -> vm.nav.go(if (l.trashed) Route.Trash else listRoute(l.id, state.inboxId)) },
                ),
                reminders = ReminderActions(
                    onOpenTask = { id, title -> onOpenTask(TaskRow(id, title, false)) },
                    // The routine's details open on the Routines page ([RoutinesScreen] reads it).
                    onOpenRoutine = { id ->
                        ui.openRoutine = id
                        vm.nav.go(Route.Routines)
                    },
                    onSeen = model::seen,
                    onDone = model::done,
                    onSnooze = model::snooze,
                ),
                onTab = { tab -> vm.nav.swap(tab.route) },
                onMore = model::more,
                // @feature:updates.for-you
                onActivity = { vm.nav.go(Route.Activity) },
            )
        }
        UpdatesScreen(model, ui, active = !below, actions)
    }
}
