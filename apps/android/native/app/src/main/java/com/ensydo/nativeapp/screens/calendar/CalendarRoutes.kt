package com.ensydo.nativeapp.screens.calendar

import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope

/** The calendar routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.calendarRoutes() {
    on<Route.Calendar> {
        val context = LocalContext.current
        CalendarScreen(viewModel { CalendarViewModel(vm.screens, CalendarRangeStore.prefs(context.applicationContext)) }, onAdd = { ui.newTaskAt(it) }, onOpen = onOpenTask)
    }
}
