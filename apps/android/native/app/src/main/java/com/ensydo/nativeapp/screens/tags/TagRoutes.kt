package com.ensydo.nativeapp.screens.tags

import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.devOn
import com.ensydo.nativeapp.screens.smart.KeptLook
import com.ensydo.nativeapp.screens.smart.PrefsSmartLookStore
import com.ensydo.nativeapp.screens.smart.SmartView
import com.ensydo.nativeapp.screens.view.ViewPageScreen
import com.ensydo.nativeapp.screens.view.ViewPageViewModel
import com.ensydo.nativeapp.screens.view.tagEmpty
import com.ensydo.nativeapp.screens.view.tagHead

/** The tags routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.tagRoutes() {
    on<Route.Tag> { route ->
        ViewPageScreen(
            // Its look (View options, the Completed chip, List or Board) is kept on this device, one for
            // every tag (the web's `view-config` and `view:tag` by kind; Sk7dTdLv).
            vm = LocalContext.current.let { context ->
                viewModel {
                    ViewPageViewModel(
                        vm.screens,
                        route::keyOf,
                        KeptLook(PrefsSmartLookStore(context), SmartView.Tag),
                        tasksAdded = vm.addEnds.added,
                        boardOf = { SmartView.Tag.boardKey(it, route.name) },
                    )
                }
            },
            head = tagHead(route.name),
            empty = tagEmpty(),
            tag = route.tag,
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
            onDropColumn = vm::dropColumn,
            // (Behind the developer switch with the board, views.smart-board.)
            smart = devOn(DevSwitches.SmartBoard),
        )
    }
}
