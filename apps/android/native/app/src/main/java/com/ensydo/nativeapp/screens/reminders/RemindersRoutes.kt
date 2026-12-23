package com.ensydo.nativeapp.screens.reminders

import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope

/** The Reminders tool's route, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.remindersRoutes() {
    // @feature:reminders.page
    on<Route.Reminders> {
        val context = LocalContext.current
        RemindersScreen(
            vm = viewModel { RemindersViewModel(vm.screens, RemindersStore.prefs(context.applicationContext)) },
            ui = ui,
            onOpenTask = { id, title -> onOpenTask(TaskRow(id, title, false)) },
            // The routine's details open on the Routines page ([RoutinesScreen] reads it).
            onOpenRoutine = { id ->
                ui.openRoutine = id
                vm.nav.go(Route.Routines)
            },
            // The Updates tool's tabs (the web's Updates › Reminders).
            onTab = { tab -> vm.nav.swap(tab.route) },
        )
    }
}
