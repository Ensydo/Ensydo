package com.ensydo.nativeapp.screens.tags

import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.screens.smart.KeptLook
import com.ensydo.nativeapp.screens.smart.PrefsSmartLookStore
import com.ensydo.nativeapp.screens.smart.SmartView
import com.ensydo.nativeapp.screens.smart.doneKey
import com.ensydo.nativeapp.screens.view.ViewPageScreen
import com.ensydo.nativeapp.screens.view.ViewPageViewModel
import com.ensydo.nativeapp.screens.view.tagEmpty
import com.ensydo.nativeapp.screens.view.tagHead

/** The tags routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.tagRoutes() {
    // @feature:tags.view
    on<Route.Tag> { route ->
        // Its look (View options, List or Board) is kept on this device, one for every tag (the web's
        // `view-config` and `view:tag` by kind; Sk7dTdLv); the Completed chip's, each tag its own.
        val context = LocalContext.current
        val tagVm = viewModel {
            ViewPageViewModel(
                vm.screens,
                route::keyOf,
                KeptLook(PrefsSmartLookStore(context), SmartView.Tag, doneKey(tag = route.name)),
                tasksAdded = vm.addEnds.added,
                boardOf = { SmartView.Tag.boardKey(it, route.name) },
                store = PrefsListStore(context),
            )
        }
        // The tag's colour as the core has it, the board's while it's one.
        val asBoard = tagVm.showsBoard.collectAsState().value
        val colour = if (asBoard) {
            (tagVm.board.collectAsState().value as? ScreenState.Ready)?.model?.tagColor
        } else {
            (tagVm.state.collectAsState().value as? ScreenState.Ready)?.model?.tagColor
        }
        // ⋮ offers its colour, Rename and Remove from all tasks while its page is on screen.
        // (Each page by its own token: one going doesn't clear another's, the same tag's included.)
        val page = ui.tagPage
        val me = remember { Any() }
        DisposableEffect(page, route.name, below) {
            if (!below) page.shows(me, route.name)
            onDispose { page.left(me) }
        }
        LaunchedEffect(page, colour, below) { if (!below) page.coloured(me, colour) }
        ViewPageScreen(
            vm = tagVm,
            head = tagHead(route.name, colour?.color),
            empty = tagEmpty(),
            tag = route.tag,
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
            onDropColumn = vm::dropColumn,
            smart = true,
        )
        if (!below) TagSheets(page, onRename = vm::renameShownTag, onColor = vm::colorTag, screens = vm.screens)
    }
}
