package com.ensydo.nativeapp.screens.tags

import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.view.ViewPageScreen
import com.ensydo.nativeapp.screens.view.ViewPageViewModel
import com.ensydo.nativeapp.screens.view.tagEmpty
import com.ensydo.nativeapp.screens.view.tagHead

/** The tags routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.tagRoutes() {
    on<Route.Tag> { route ->
        ViewPageScreen(
            vm = viewModel { ViewPageViewModel(vm.screens, requireNotNull(route.coreKey), vm.addEnds.added) },
            head = tagHead(route.name),
            empty = tagEmpty(route.name),
            tag = route.tag,
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
        )
    }
}
