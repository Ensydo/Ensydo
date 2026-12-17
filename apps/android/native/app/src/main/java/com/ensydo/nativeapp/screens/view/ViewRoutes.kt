package com.ensydo.nativeapp.screens.view

import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope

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
}
